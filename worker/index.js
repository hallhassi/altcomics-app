/**
 * Cloudflare Worker for authenticated R2 image uploads, deletes, and usage stats.
 *
 * Bindings & Environment Variables (configure in Cloudflare Dashboard or wrangler.toml):
 * - R2 Bucket Binding: IMAGES_BUCKET
 * - Var: FIREBASE_PROJECT_ID (e.g. "massive-sign-3k4jk")
 * - Var: PUBLIC_BASE_URL     (e.g. "https://img.altcomics.org")
 * - Var: ALLOWED_ORIGINS     (comma-separated origins, e.g. dev URL, shared URL, custom domain)
 * - Var: ALLOWED_EMAILS      (optional comma-separated Google emails allowed to upload/delete/view usage)
 * - Var: MAX_BUCKET_GB       (optional hard storage ceiling in GB, defaults to 9; set 0 to disable)
 * - Var: CF_ACCOUNT_ID       (optional Cloudflare Account ID for GraphQL R2 usage stats)
 * - Var: CF_ZONE_ID          (optional Cloudflare Zone ID for zone-level Image Transformations stats)
 * - Secret: CF_API_TOKEN     (optional Cloudflare API Token with Account Analytics: Read, plus Zone: Read & Zone Analytics: Read for Image Transformations)
 * - Var: R2_BUCKET_NAME      (optional bucket name for GraphQL filter, defaults to "altcomics-images")
 * - Var: BILLING_CYCLE_DAY   (optional UTC day of month 1-28 when your Cloudflare billing cycle resets)
 * - Secret: GITHUB_TOKEN     (GitHub PAT with Contents: Read and write for publishing books)
 * - Var: GITHUB_REPO         (GitHub repository in "owner/repo" format for publishing books)
 * - Var: GITHUB_BRANCH       (optional branch name; defaults to repository default branch)
 * - Var: SITE_BASE_URL       (optional public site URL, defaults to "https://altcomics.org")
 */

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CF_GRAPHQL_URL = 'https://api.cloudflare.com/client/v4/graphql';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB per image
const DEFAULT_MAX_BUCKET_GB = 9; // Safe buffer under R2's 10 GB free tier
const FREE_STORAGE_LIMIT_BYTES = 10_000_000_000; // 10 GB
const FREE_WRITES_LIMIT = 1_000_000; // 1M Class A ops / month
const FREE_READS_LIMIT = 10_000_000; // 10M Class B ops / month
const FREE_TRANSFORMATIONS_LIMIT = 5_000; // 5K unique image transformations / month
const USAGE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes for bucket.list() fallback
const GRAPHQL_CACHE_TTL_MS = 55 * 1000; // 55 seconds for GraphQL usage response
const UID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const FILE_RE = /^[a-zA-Z0-9_\-]{1,128}\.[a-z0-9]{2,5}$/;
const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const GITHUB_BRANCH_RE = /^[a-zA-Z0-9._\/-]{1,128}$/;
const MAX_PUBLISH_HTML_BYTES = 1_000_000;
const MAX_PUBLISH_CSS_BYTES = 100_000;
const MAX_INDEX_HTML_BYTES = 100_000;
const MAX_TIMED_NOTICE_BYTES = 32_768;
const RESERVED_SLUGS = new Set([
  'index',
  '404',
  'edit',
  'reader',
  'style',
  'editor',
  'db',
  'pdf',
  'firebase',
  'firebase-applet-config',
  'cname',
]);

const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/apng': 'apng',
  'image/x-icon': 'ico',
};

const CLASS_B_ACTIONS = new Set([
  'HeadBucket',
  'HeadObject',
  'GetObject',
  'UsageSummary',
  'GetBucketEncryption',
  'GetBucketLocation',
  'GetBucketCors',
  'GetBucketLifecycleConfiguration',
  'GetBucketDomain',
  'ReportUsageSummary',
]);

const FREE_ACTIONS = new Set([
  'DeleteObject',
  'DeleteObjects',
  'DeleteBucket',
  'AbortMultipartUpload',
]);

let jwksCache = { keys: null, expiresAt: 0 };
let bucketUsageCache = { bytes: null, expiresAt: 0 };
let graphqlUsageCache = { data: null, expiresAt: 0 };
let transformationsSchemaCache = null;

function base64UrlToUint8Array(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeJwtPart(part) {
  const json = new TextDecoder().decode(base64UrlToUint8Array(part));
  return JSON.parse(json);
}

async function getFirebasePublicKeys(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && jwksCache.keys && now < jwksCache.expiresAt) return jwksCache.keys;

  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error('Unable to fetch Firebase public keys');

  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/.exec(cc);
  const ttlMs = (maxAgeMatch ? Number(maxAgeMatch[1]) : 3600) * 1000;

  const body = await res.json();
  jwksCache = { keys: body.keys || [], expiresAt: now + ttlMs };
  return jwksCache.keys;
}

async function verifyFirebaseToken(authHeader, rawProjectId) {
  const projectId = (rawProjectId || '').trim().replace(/^["']|["']$/g, '');
  if (!projectId) return { error: 'missing_firebase_project_id' };
  if (!authHeader || !authHeader.startsWith('Bearer ')) return { error: 'missing_auth_header' };
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return { error: 'malformed_jwt' };

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    return { error: 'invalid_jwt_encoding' };
  }

  if (header.alg !== 'RS256' || !header.kid) return { error: 'invalid_jwt_header' };

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return { error: 'project_id_mismatch' };
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return { error: 'issuer_mismatch' };
  if (!UID_RE.test(payload.sub || '')) return { error: 'invalid_sub' };
  if (payload.email_verified !== true) return { error: 'email_unverified' };
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return { error: 'token_expired' };
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return { error: 'token_iat_future' };

  let keys = await getFirebasePublicKeys(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getFirebasePublicKeys(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) return { error: 'kid_not_found' };

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToUint8Array(parts[2]);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput);
  return valid ? { user: payload } : { error: 'invalid_signature' };
}

function isEmailAllowed(user, env) {
  const allowed = (env.ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) return false;
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  return Boolean(email && allowed.includes(email));
}

function getMaxBucketBytes(env) {
  const raw = env.MAX_BUCKET_GB;
  const gb = raw === undefined || raw === null || String(raw).trim() === ''
    ? DEFAULT_MAX_BUCKET_GB
    : Number(raw);
  if (!Number.isFinite(gb) || gb <= 0) return 0;
  return Math.floor(gb * 1_000_000_000);
}

async function getBucketUsedBytes(bucket) {
  const now = Date.now();
  if (bucketUsageCache.bytes !== null && now < bucketUsageCache.expiresAt) {
    return bucketUsageCache.bytes;
  }

  let total = 0;
  let cursor;
  for (let page = 0; page < 100; page++) {
    const listed = await bucket.list({ cursor, limit: 1000 });
    for (const obj of listed.objects) {
      total += obj.size || 0;
    }
    if (!listed.truncated) break;
    cursor = listed.cursor;
  }

  bucketUsageCache = { bytes: total, expiresAt: now + USAGE_CACHE_TTL_MS };
  return total;
}

function getBillingWindowStart(env, nowDate) {
  const cycleDay = Number(env.BILLING_CYCLE_DAY);
  if (Number.isInteger(cycleDay) && cycleDay >= 1 && cycleDay <= 28) {
    const year = nowDate.getUTCFullYear();
    const month = nowDate.getUTCMonth();
    const start =
      nowDate.getUTCDate() >= cycleDay
        ? new Date(Date.UTC(year, month, cycleDay, 0, 0, 0))
        : new Date(Date.UTC(year, month - 1, cycleDay, 0, 0, 0));
    // Cloudflare R2 analytics datasets allow at most 31 days per query
    const minStart = new Date(nowDate.getTime() - 30 * 24 * 60 * 60 * 1000);
    return start < minStart ? minStart : start;
  }
  return new Date(nowDate.getTime() - 30 * 24 * 60 * 60 * 1000);
}

function getTransformationsWindowStart(env, nowDate) {
  const cycleDay = Number(env.BILLING_CYCLE_DAY);
  const year = nowDate.getUTCFullYear();
  const month = nowDate.getUTCMonth();
  if (Number.isInteger(cycleDay) && cycleDay >= 1 && cycleDay <= 28) {
    return nowDate.getUTCDate() >= cycleDay
      ? new Date(Date.UTC(year, month, cycleDay, 0, 0, 0))
      : new Date(Date.UTC(year, month - 1, cycleDay, 0, 0, 0));
  }
  // Match Cloudflare's 30-day Images Transformations dashboard window when no billing day is set.
  return new Date(nowDate.getTime() - 30 * 24 * 60 * 60 * 1000);
}

async function getR2UsageReport(env) {
  const now = Date.now();
  if (graphqlUsageCache.data && now < graphqlUsageCache.expiresAt) {
    return graphqlUsageCache.data;
  }

  const accountId = (env.CF_ACCOUNT_ID || '').trim().replace(/^["']|["']$/g, '');
  const apiToken = (env.CF_API_TOKEN || '').trim().replace(/^["']|["']$/g, '');
  const bucketName = (env.R2_BUCKET_NAME || 'altcomics-images').trim().replace(/^["']|["']$/g, '');

  if (!accountId || !apiToken) {
    const storageBytes = await getBucketUsedBytes(env.IMAGES_BUCKET);
    return {
      storageBytes,
      storageLimitBytes: FREE_STORAGE_LIMIT_BYTES,
      writes: null,
      writesLimit: FREE_WRITES_LIMIT,
      reads: null,
      readsLimit: FREE_READS_LIMIT,
      transformations: null,
      transformationsLimit: FREE_TRANSFORMATIONS_LIMIT,
      transformationsSource: null,
      analyticsConfigured: false,
    };
  }

  const nowDate = new Date(now);
  const opsStart = getBillingWindowStart(env, nowDate).toISOString();
  const storageStart = new Date(now - 48 * 60 * 60 * 1000).toISOString();
  const end = nowDate.toISOString();

  const query = `
    query R2Usage($accountTag: String!, $bucketName: String!, $opsStart: Time!, $storageStart: Time!, $end: Time!) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          r2OperationsAdaptiveGroups(
            limit: 1000
            filter: {
              bucketName: $bucketName
              datetime_geq: $opsStart
              datetime_leq: $end
            }
          ) {
            sum {
              requests
            }
            dimensions {
              actionType
            }
          }
          r2StorageAdaptiveGroups(
            limit: 1
            orderBy: [datetime_DESC]
            filter: {
              bucketName: $bucketName
              datetime_geq: $storageStart
              datetime_leq: $end
            }
          ) {
            dimensions {
              datetime
            }
            max {
              payloadSize
              metadataSize
            }
          }
        }
      }
    }
  `;

  const res = await fetch(CF_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: {
        accountTag: accountId,
        bucketName,
        opsStart,
        storageStart,
        end,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Cloudflare GraphQL error (${res.status})`);
  }

  const body = await res.json();
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    throw new Error(body.errors[0].message || 'Cloudflare GraphQL query error');
  }

  const account = body?.data?.viewer?.accounts?.[0] || {};
  const opGroups = Array.isArray(account.r2OperationsAdaptiveGroups)
    ? account.r2OperationsAdaptiveGroups
    : [];
  const storageGroups = Array.isArray(account.r2StorageAdaptiveGroups)
    ? account.r2StorageAdaptiveGroups
    : [];

  let writes = 0;
  let reads = 0;
  const actions = {};
  for (const row of opGroups) {
    const action = row?.dimensions?.actionType || '';
    const count = Number(row?.sum?.requests || 0);
    if (!count) continue;
    if (action) actions[action] = (actions[action] || 0) + count;
    if (FREE_ACTIONS.has(action)) continue;
    if (CLASS_B_ACTIONS.has(action)) reads += count;
    else writes += count;
  }

  let storageBytes = 0;
  if (storageGroups.length > 0 && storageGroups[0]?.max) {
    storageBytes =
      Number(storageGroups[0].max.payloadSize || 0) +
      Number(storageGroups[0].max.metadataSize || 0);
  } else if (bucketUsageCache.bytes !== null) {
    storageBytes = bucketUsageCache.bytes;
  }

  const transformsStart = getTransformationsWindowStart(env, nowDate)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
  const transformsEnd = nowDate.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const transformResult = await getImageTransformationsCount(
    env,
    accountId,
    apiToken,
    transformsStart,
    transformsEnd
  );

  const report = {
    storageBytes,
    storageLimitBytes: FREE_STORAGE_LIMIT_BYTES,
    writes,
    writesLimit: FREE_WRITES_LIMIT,
    reads,
    readsLimit: FREE_READS_LIMIT,
    transformations: transformResult.count,
    transformationsLimit: FREE_TRANSFORMATIONS_LIMIT,
    transformationsSource: transformResult.source,
    transformationsDebug: transformResult.debug || null,
    actions,
    analyticsConfigured: true,
  };

  graphqlUsageCache = { data: report, expiresAt: now + GRAPHQL_CACHE_TTL_MS };
  return report;
}

const GQL_TYPE_SELECTION =
  'kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } }';

function unwrapGraphQLType(typeObj) {
  let cur = typeObj;
  while (cur && !cur.name && cur.ofType) cur = cur.ofType;
  return cur ? { kind: cur.kind || null, name: cur.name || null } : { kind: null, name: null };
}

function isNumericGraphQLType(typeObj) {
  const { kind, name } = unwrapGraphQLType(typeObj);
  if (!name) return false;
  if (kind && kind !== 'SCALAR') return false;
  return /^(Int|Float|int\d*|uint\d*|float\d*|BigInt|Number)$/i.test(name);
}

function pickBestUniqueMetricField(fieldsList, allowGenericOnUniqueDataset = false) {
  const numeric = (fieldsList || []).filter((f) => isNumericGraphQLType(f.type));
  if (numeric.length === 0) return null;
  const uniquePreferred = [
    /unique.*transform/i,
    /^uniques?$/i,
    /^uniqueImages$/i,
    /unique/i,
  ];
  for (const re of uniquePreferred) {
    const match = numeric.find((f) => re.test(f.name));
    if (match) return match;
  }
  if (!allowGenericOnUniqueDataset) return null;
  const datasetPreferred = [
    /transform/i,
    /^(count|images|total|value)$/i,
  ];
  for (const re of datasetPreferred) {
    const match = numeric.find((f) => re.test(f.name));
    if (match) return match;
  }
  const nonSize = numeric.find(
    (f) => !/(request|byte|size|width|height|status|code|duration|latency|time|date|sample)/i.test(f.name)
  );
  return nonSize || null;
}

async function runCloudflareGraphQL(apiToken, query, variables = {}) {
  const res = await fetch(CF_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) return null;
  const body = await res.json();
  if (Array.isArray(body.errors) && body.errors.length > 0) return null;
  return body.data || null;
}

let cachedZoneId = null;

async function resolveCloudflareZoneId(env, accountId, apiToken) {
  const explicit = (env.CF_ZONE_ID || '').trim().replace(/^["']|["']$/g, '');
  if (explicit) return explicit;
  if (cachedZoneId) return cachedZoneId;

  const candidateHosts = [];
  for (const rawUrl of [env.PUBLIC_BASE_URL, env.SITE_BASE_URL]) {
    if (!rawUrl) continue;
    try {
      const host = new URL(String(rawUrl).trim()).hostname.toLowerCase();
      if (!host) continue;
      const parts = host.split('.');
      if (parts.length >= 2) {
        const root = parts.slice(-2).join('.');
        if (!candidateHosts.includes(root)) candidateHosts.push(root);
      }
      if (!candidateHosts.includes(host)) candidateHosts.push(host);
    } catch {}
  }

  for (const zoneName of candidateHosts) {
    try {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/zones?name=${encodeURIComponent(zoneName)}&per_page=1`,
        {
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
        }
      );
      if (!res.ok) continue;
      const body = await res.json();
      const id = body?.result?.[0]?.id;
      if (id) {
        cachedZoneId = id;
        return id;
      }
    } catch {}
  }

  if (accountId) {
    try {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/zones?account.id=${encodeURIComponent(accountId)}&per_page=20`,
        {
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
        }
      );
      if (res.ok) {
        const body = await res.json();
        const zones = Array.isArray(body?.result) ? body.result : [];
        const matched =
          zones.find((z) => candidateHosts.includes(String(z?.name || '').toLowerCase())) ||
          (zones.length === 1 ? zones[0] : null);
        if (matched?.id) {
          cachedZoneId = matched.id;
          return matched.id;
        }
      }
    } catch {}
  }

  return null;
}

async function buildTransformationsSpecs(apiToken, field, scope) {
  const itemTypeName = unwrapGraphQLType(field.type).name;
  if (!itemTypeName) return [];

  const isUniqueDataset = /unique/i.test(field.name);
  const isTransformDataset = /(transform|resiz)/i.test(field.name);
  const filterArg = (field.args || []).find((a) => a.name === 'filter');
  const filterTypeName = filterArg ? unwrapGraphQLType(filterArg.type).name : null;
  const hasLimit = (field.args || []).some((a) => a.name === 'limit');

  const details = await runCloudflareGraphQL(
    apiToken,
    `query ($itemType: String!, $filterType: String!) {
      itemType: __type(name: $itemType) {
        fields { name type { ${GQL_TYPE_SELECTION} } }
      }
      filterType: __type(name: $filterType) {
        inputFields { name type { ${GQL_TYPE_SELECTION} } }
      }
    }`,
    { itemType: itemTypeName, filterType: filterTypeName || '' }
  );

  const itemFields = details?.itemType?.fields || [];
  const filterFieldMap = new Map(
    (details?.filterType?.inputFields || []).map((f) => [f.name, unwrapGraphQLType(f.type).name])
  );

  const filterPairs = [
    { startField: 'datetime_geq', endField: 'datetime_leq', kind: 'datetime' },
    { startField: 'datetime_geq', endField: 'datetime_lt', kind: 'datetime' },
    { startField: 'date_geq', endField: 'date_leq', kind: 'date' },
    { startField: 'date_geq', endField: 'date_lt', kind: 'dateLt' },
    { startField: 'datetimeHour_geq', endField: 'datetimeHour_leq', kind: 'datetimeHour' },
    { startField: 'datetimeMinute_geq', endField: 'datetimeMinute_leq', kind: 'datetimeMinute' },
  ];
  const matchedFilters = [];
  for (const pair of filterPairs) {
    const startType = filterFieldMap.get(pair.startField);
    const endType = filterFieldMap.get(pair.endField);
    if (startType && endType) {
      matchedFilters.push({ ...pair, startType, endType });
    }
  }
  if (matchedFilters.length === 0) {
    if (filterFieldMap.has('date_geq')) {
      matchedFilters.push({
        startField: 'date_geq',
        endField: null,
        kind: 'date',
        startType: filterFieldMap.get('date_geq'),
        endType: null,
      });
    } else if (filterFieldMap.has('datetime_geq')) {
      matchedFilters.push({
        startField: 'datetime_geq',
        endField: null,
        kind: 'datetime',
        startType: filterFieldMap.get('datetime_geq'),
        endType: null,
      });
    } else {
      matchedFilters.push(null);
    }
  }
  // Keep at most one datetime filter and one date filter per dataset
  const filterCandidates = [];
  const dtFilter = matchedFilters.find((f) => f && f.kind.startsWith('datetime'));
  const dateFilter = matchedFilters.find((f) => f && f.kind.startsWith('date'));
  if (dtFilter) filterCandidates.push(dtFilter);
  if (dateFilter) filterCandidates.push(dateFilter);
  if (filterCandidates.length === 0) filterCandidates.push(matchedFilters[0] || null);

  const metricChoices = [];
  const addMetricChoice = (selection, valuePath, priority) => {
    const key = valuePath.join('.');
    if (!metricChoices.some((m) => m.key === key)) {
      metricChoices.push({ key, selection, valuePath, priority });
    }
  };

  for (const f of itemFields) {
    if (isNumericGraphQLType(f.type) && /(unique.*transform|unique.*image|^uniques?$)/i.test(f.name)) {
      addMetricChoice(f.name, [f.name], 1);
    }
  }

  const containerNames = ['uniq', 'max', 'sum'];
  const containers = containerNames
    .map((name) => {
      const cf = itemFields.find((f) => f.name === name);
      const typeName = cf ? unwrapGraphQLType(cf.type).name : null;
      return typeName ? { name, typeName } : null;
    })
    .filter(Boolean);

  if (containers.length > 0) {
    const subQuery = containers
      .map((c, idx) => `c${idx}: __type(name: "${c.typeName}") { fields { name type { ${GQL_TYPE_SELECTION} } } }`)
      .join('\n');
    const subData = await runCloudflareGraphQL(apiToken, `query { ${subQuery} }`);
    if (subData) {
      for (let idx = 0; idx < containers.length; idx++) {
        const containerName = containers[idx].name;
        const allowGeneric = isUniqueDataset || isTransformDataset || containerName === 'uniq';
        const metric = pickBestUniqueMetricField(subData[`c${idx}`]?.fields || [], allowGeneric);
        if (metric) {
          const priority =
            containerName === 'uniq' || /unique/i.test(metric.name)
              ? 2
              : isUniqueDataset
                ? 3
                : 4;
          addMetricChoice(`${containerName} { ${metric.name} }`, [containerName, metric.name], priority);
        }
      }
    }
  }

  if (isUniqueDataset || isTransformDataset) {
    const fallbackDirect = pickBestUniqueMetricField(itemFields, true);
    if (fallbackDirect) {
      addMetricChoice(fallbackDirect.name, [fallbackDirect.name], isUniqueDataset ? 3 : 5);
    }
  }

  metricChoices.sort((a, b) => a.priority - b.priority);
  const specs = [];
  for (const m of metricChoices) {
    const aggregateMode =
      /accumulated/i.test(field.name) || m.valuePath[0] === 'max' || m.valuePath[0] === 'uniq'
        ? 'max'
        : 'sum';
    for (const filterSpec of filterCandidates) {
      specs.push({
        scope,
        fieldName: field.name,
        hasLimit,
        filterSpec,
        selection: m.selection,
        valuePath: m.valuePath,
        aggregateMode,
        sourceLabel: `${scope}.${field.name}:${m.valuePath.join('.')}${filterSpec ? `(${filterSpec.startField})` : ''}`,
      });
    }
  }
  return specs;
}

async function discoverTransformationsSpecsForScope(apiToken, scope) {
  const lowerName = scope === 'zone' ? 'zone' : 'account';
  const upperName = scope === 'zone' ? 'Zone' : 'Account';
  const introspection = await runCloudflareGraphQL(
    apiToken,
    `query {
      lower: __type(name: "${lowerName}") {
        fields {
          name
          args { name type { ${GQL_TYPE_SELECTION} } }
          type { ${GQL_TYPE_SELECTION} }
        }
      }
      upper: __type(name: "${upperName}") {
        fields {
          name
          args { name type { ${GQL_TYPE_SELECTION} } }
          type { ${GQL_TYPE_SELECTION} }
        }
      }
    }`
  );

  const fields = introspection?.lower?.fields || introspection?.upper?.fields || [];
  if (fields.length === 0) return [];

  const preferredNames = [
    'imagesUniqueTransformations',
    'imagesUniqueTransformationsAccumulatedSinceStartOfMonth',
    'imagesUniqueTransformationsAdaptiveGroups',
    'imagesUniqueTransformations1dGroups',
    'imagesUniqueTransformations1mGroups',
    'imagesUniqueGroups',
    'imagesTransformationsAdaptiveGroups',
    'imagesTransformations1dGroups',
    'imagesResizingRequests1dGroups',
    'imageResizingRequests1dGroups',
    'imagesResizingRequests1mGroups',
    'imageResizingRequests1mGroups',
  ];
  const candidates = [];
  const seen = new Set();
  for (const name of preferredNames) {
    const match = fields.find((f) => f.name === name);
    if (match && !seen.has(match.name)) {
      candidates.push(match);
      seen.add(match.name);
    }
  }
  for (const f of fields) {
    if (
      !seen.has(f.name) &&
      /unique.*transform|images?Unique|(image|resiz).*(transform|resiz|unique)|transform.*image/i.test(f.name)
    ) {
      candidates.push(f);
      seen.add(f.name);
    }
  }

  const specs = [];
  for (const candidate of candidates.slice(0, 24)) {
    const built = await buildTransformationsSpecs(apiToken, candidate, scope);
    if (built.length > 0) specs.push(...built);
  }
  return specs;
}

async function queryTransformationsWithSpec(spec, scopeTag, apiToken, windowStart, end) {
  const isZone = spec.scope === 'zone';
  const tagVarName = isZone ? 'zoneTag' : 'accountTag';
  const rootField = isZone ? 'zones' : 'accounts';
  const argParts = [];
  const varDefs = [`$${tagVarName}: String!`];
  const variables = { [tagVarName]: scopeTag };

  if (spec.hasLimit) argParts.push('limit: 1000');
  if (spec.filterSpec) {
    const { startField, endField, startType, endType, kind } = spec.filterSpec;
    varDefs.push(`$start: ${startType}!`);
    const filterParts = [`${startField}: $start`];
    if (endField && endType) {
      varDefs.push(`$end: ${endType}!`);
      filterParts.push(`${endField}: $end`);
    }
    argParts.push(`filter: { ${filterParts.join(', ')} }`);

    if (kind === 'date') {
      variables.start = windowStart.slice(0, 10);
      if (endField) variables.end = end.slice(0, 10);
    } else if (kind === 'dateLt') {
      const nextDay = new Date(Date.parse(end) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      variables.start = windowStart.slice(0, 10);
      if (endField) variables.end = nextDay;
    } else if (kind === 'datetimeHour') {
      variables.start = `${windowStart.slice(0, 13)}:00:00Z`;
      if (endField) variables.end = `${end.slice(0, 13)}:00:00Z`;
    } else if (kind === 'datetimeMinute') {
      variables.start = `${windowStart.slice(0, 16)}:00Z`;
      if (endField) variables.end = `${end.slice(0, 16)}:00Z`;
    } else {
      variables.start = windowStart;
      if (endField) variables.end = end;
    }
  }

  const argsClause = argParts.length ? `(${argParts.join(', ')})` : '';
  const query = `
    query ImageTransformationsUsage(${varDefs.join(', ')}) {
      viewer {
        ${rootField}(filter: { ${tagVarName}: $${tagVarName} }) {
          rows: ${spec.fieldName}${argsClause} {
            ${spec.selection}
          }
        }
      }
    }
  `;

  const data = await runCloudflareGraphQL(apiToken, query, variables);
  if (!data) return null;
  const rawRows = data?.viewer?.[rootField]?.[0]?.rows;
  if (rawRows === null || rawRows === undefined) return null;
  const rows = Array.isArray(rawRows) ? rawRows : [rawRows];

  let total = 0;
  for (const row of rows) {
    let val = row;
    for (const key of spec.valuePath) {
      val = val ? val[key] : null;
    }
    const num = Number(val || 0);
    if (!Number.isFinite(num)) continue;
    total = spec.aggregateMode === 'max' ? Math.max(total, num) : total + num;
  }
  return total;
}

async function getImageTransformationsCount(env, accountId, apiToken, windowStart, end) {
  try {
    if (transformationsSchemaCache) {
      const scopeTag =
        transformationsSchemaCache.scope === 'zone'
          ? await resolveCloudflareZoneId(env, accountId, apiToken)
          : accountId;
      if (scopeTag) {
        const cachedCount = await queryTransformationsWithSpec(
          transformationsSchemaCache,
          scopeTag,
          apiToken,
          windowStart,
          end
        );
        if (typeof cachedCount === 'number' && cachedCount > 0) {
          return { count: cachedCount, source: transformationsSchemaCache.sourceLabel };
        }
      }
      transformationsSchemaCache = null;
    }

    let fallbackZeroSpec = null;
    const probed = [];

    const accountSpecs = await discoverTransformationsSpecsForScope(apiToken, 'account');
    for (const spec of accountSpecs) {
      const count = await queryTransformationsWithSpec(spec, accountId, apiToken, windowStart, end);
      probed.push({ source: spec.sourceLabel, count });
      if (typeof count !== 'number') continue;
      if (count > 0) {
        transformationsSchemaCache = spec;
        return { count, source: spec.sourceLabel };
      }
      if (!fallbackZeroSpec) fallbackZeroSpec = spec;
    }

    const zoneId = await resolveCloudflareZoneId(env, accountId, apiToken);
    if (zoneId) {
      const zoneSpecs = await discoverTransformationsSpecsForScope(apiToken, 'zone');
      for (const spec of zoneSpecs) {
        const count = await queryTransformationsWithSpec(spec, zoneId, apiToken, windowStart, end);
        probed.push({ source: spec.sourceLabel, count });
        if (typeof count !== 'number') continue;
        if (count > 0) {
          transformationsSchemaCache = spec;
          return { count, source: spec.sourceLabel };
        }
        if (!fallbackZeroSpec) fallbackZeroSpec = spec;
      }
    }

    const debug = {
      windowStart,
      end,
      zoneResolved: Boolean(zoneId),
      probed: probed.slice(0, 12),
    };
    if (fallbackZeroSpec) {
      return { count: 0, source: fallbackZeroSpec.sourceLabel, debug };
    }
    return { count: null, source: null, debug };
  } catch {
    return { count: null, source: null };
  }
}

function isPrivateIpv4Octets(a, b) {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isPrivateOrLocalHostname(hostname) {
  const host = (hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  // IPv6 loopback, unspecified, link-local, unique-local (fc00::/7), and IPv4-mapped ranges
  if (host.includes(':')) {
    if (
      host === '::' ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:0' ||
      host === '0:0:0:0:0:0:0:1' ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      /^f[cd][0-9a-f]{2}:/.test(host)
    ) {
      return true;
    }
    const mappedDotted = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (mappedDotted) {
      return isPrivateIpv4Octets(Number(mappedDotted[1]), Number(mappedDotted[2]));
    }
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
    }
    return false;
  }

  // IPv4 private / loopback / link-local / CGNAT / multicast / reserved ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return isPrivateIpv4Octets(Number(ipv4[1]), Number(ipv4[2]));
  }
  return false;
}

function parseSafeExternalUrl(raw, publicBaseUrl) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  if (isPrivateOrLocalHostname(parsed.hostname)) return null;

  const base = (publicBaseUrl || '').replace(/\/+$/, '');
  if (base && parsed.href.startsWith(`${base}/`)) return null;

  return parsed;
}

async function fetchExternalImageBytes(rawUrl, publicBaseUrl) {
  let current = parseSafeExternalUrl(rawUrl, publicBaseUrl);
  if (!current) return { error: 'Invalid or disallowed URL', status: 400 };

  let res = null;
  for (let hop = 0; hop < 4; hop++) {
    res = await fetch(current.href, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('Location');
      if (!location) return { error: 'Invalid redirect', status: 502 };
      let nextUrl;
      try {
        nextUrl = new URL(location, current.href).href;
      } catch {
        return { error: 'Invalid redirect URL', status: 502 };
      }
      current = parseSafeExternalUrl(nextUrl, publicBaseUrl);
      if (!current) return { error: 'Redirect to disallowed URL', status: 400 };
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    return { error: `Failed to fetch remote image (${res ? res.status : 0})`, status: 502 };
  }

  const contentType = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = EXT_BY_MIME[contentType];
  if (!ext) {
    return { error: 'Remote URL did not return a supported image type', status: 415 };
  }

  const contentLength = Number(res.headers.get('Content-Length') || 0);
  if (contentLength > MAX_UPLOAD_BYTES) {
    return { error: 'Remote image exceeds 15 MB limit', status: 413 };
  }

  if (!res.body) {
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
      return { error: 'Invalid remote image size', status: 413 };
    }
    return { bytes, contentType, ext };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_UPLOAD_BYTES) {
      try {
        await reader.cancel();
      } catch {}
      return { error: 'Remote image exceeds 15 MB limit', status: 413 };
    }
    chunks.push(value);
  }

  if (total === 0) {
    return { error: 'Remote image was empty', status: 400 };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { bytes: merged.buffer, contentType, ext };
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (!origin || !allowed.includes(origin)) return null;

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      ...(corsHeaders || {}),
    },
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizePublishSlug(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^\/+/, '')
    .replace(/\.html?$/i, '');
  if (!SLUG_RE.test(cleaned)) return null;
  if (RESERVED_SLUGS.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

function decodeBase64Utf8(base64Str) {
  const cleaned = String(base64Str || '').replace(/\s+/g, '');
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function stripScriptTags(html) {
  return String(html || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
}

function insertIssueLinkIntoIndexHtml(indexHtml, slug) {
  const escapedSlugRe = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existingLinkRe = new RegExp(`href=["'](?:\\.?\\/)?${escapedSlugRe}\\.html["']`, 'i');
  if (existingLinkRe.test(indexHtml)) {
    return { html: indexHtml, changed: false };
  }

  const issuesHeadingRe = /([ \t]*)(<h2\b[^>]*>\s*issues\s*<\/h2>)/i;
  const match = issuesHeadingRe.exec(indexHtml);
  if (!match) {
    return { html: indexHtml, changed: false };
  }

  const indent = match[1] || '';
  const linkTag = `<a href="${slug}.html">${escapeHtml(slug)}</a>`;
  const updated = indexHtml.replace(issuesHeadingRe, `$1$2\n${indent}${linkTag}`);
  return { html: updated, changed: true };
}

async function githubApiRequest(token, path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'altcomics-publish-worker',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    let msg = `GitHub API error (${res.status})`;
    try {
      const parsed = JSON.parse(errBody);
      if (parsed && parsed.message) msg = `GitHub API (${res.status}): ${parsed.message}`;
    } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

function hasAllowedEmailsConfigured(env) {
  return (env.ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean).length > 0;
}

async function resolveGitHubConfig(env) {
  const token = (env.GITHUB_TOKEN || '').trim();
  const repo = (env.GITHUB_REPO || '').trim().replace(/^["']|["']$/g, '');
  const rawBranch = (env.GITHUB_BRANCH || '').trim().replace(/^["']|["']$/g, '');
  const siteBaseUrl = (env.SITE_BASE_URL || 'https://altcomics.org')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/+$/, '');

  if (!token || !repo) {
    const err = new Error('GitHub publishing is not configured on the Worker (missing GITHUB_TOKEN or GITHUB_REPO)');
    err.status = 500;
    throw err;
  }
  if (!GITHUB_REPO_RE.test(repo)) {
    const err = new Error('Invalid GITHUB_REPO configuration');
    err.status = 500;
    throw err;
  }

  let branch = rawBranch;
  if (!branch) {
    const repoInfo = await githubApiRequest(token, `/repos/${repo}`);
    branch = (repoInfo && repoInfo.default_branch) || 'main';
  }
  if (!GITHUB_BRANCH_RE.test(branch) || branch.includes('..')) {
    const err = new Error('Invalid GITHUB_BRANCH configuration');
    err.status = 500;
    throw err;
  }

  return { token, repo, branch, siteBaseUrl };
}

async function commitFilesToGitHub({ token, repo, branch }, files, message) {
  const encodedBranch = branch.split('/').map(encodeURIComponent).join('/');
  const refData = await githubApiRequest(token, `/repos/${repo}/git/ref/heads/${encodedBranch}`);
  const headCommitSha = refData?.object?.sha;
  if (!headCommitSha) throw new Error('Unable to resolve repository branch head');

  const headCommit = await githubApiRequest(token, `/repos/${repo}/git/commits/${headCommitSha}`);
  const baseTreeSha = headCommit?.tree?.sha;
  if (!baseTreeSha) throw new Error('Unable to resolve base tree');

  const treeEntries = [];
  for (const file of files) {
    const blob = await githubApiRequest(token, `/repos/${repo}/git/blobs`, {
      method: 'POST',
      body: {
        content: file.content,
        encoding: 'utf-8',
      },
    });
    treeEntries.push({
      path: file.path,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  const newTree = await githubApiRequest(token, `/repos/${repo}/git/trees`, {
    method: 'POST',
    body: {
      base_tree: baseTreeSha,
      tree: treeEntries,
    },
  });

  const newCommit = await githubApiRequest(token, `/repos/${repo}/git/commits`, {
    method: 'POST',
    body: {
      message,
      tree: newTree.sha,
      parents: [headCommitSha],
    },
  });

  await githubApiRequest(token, `/repos/${repo}/git/refs/heads/${encodedBranch}`, {
    method: 'PATCH',
    body: {
      sha: newCommit.sha,
      force: false,
    },
  });

  return newCommit.sha;
}

async function readGitHubTextFile({ token, repo, branch }, filePath) {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  const res = await githubApiRequest(
    token,
    `/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`
  );
  if (!res || typeof res.content !== 'string') return null;
  return decodeBase64Utf8(res.content);
}

async function publishBookToGitHub(env, { slug, title, bookHtml, classesCss, colorScheme }) {
  const cfg = await resolveGitHubConfig(env);
  const bookPayload = JSON.stringify(
    {
      slug,
      title,
      colorScheme: colorScheme === 'dark' ? 'dark' : 'light',
      classesCss,
      bookHtml,
    },
    null,
    2
  ) + '\n';

  const filesToCommit = [
    {
      path: `content/books/${slug}.json`,
      content: bookPayload,
    },
  ];

  let indexUpdated = false;
  try {
    const currentIndexHtml = await readGitHubTextFile(cfg, 'content/index.html');
    if (typeof currentIndexHtml === 'string') {
      const { html: nextIndexHtml, changed } = insertIssueLinkIntoIndexHtml(currentIndexHtml, slug);
      if (changed) {
        filesToCommit.push({
          path: 'content/index.html',
          content: nextIndexHtml,
        });
        indexUpdated = true;
      }
    }
  } catch (err) {
    if (err && err.status !== 404) throw err;
  }

  const commitSha = await commitFilesToGitHub(cfg, filesToCommit, `Publish ${slug}`);

  return {
    slug,
    path: `content/books/${slug}.json`,
    url: `${cfg.siteBaseUrl}/${slug}.html`,
    indexUpdated,
    commitSha,
  };
}

async function listPublishedSiteContent(env) {
  const cfg = await resolveGitHubConfig(env);
  let indexHtml = '';
  try {
    const text = await readGitHubTextFile(cfg, 'content/index.html');
    if (typeof text === 'string') indexHtml = text;
  } catch (err) {
    if (err && err.status !== 404) throw err;
  }

  let books = [];
  try {
    const entries = await githubApiRequest(
      cfg.token,
      `/repos/${cfg.repo}/contents/content/books?ref=${encodeURIComponent(cfg.branch)}`
    );
    if (Array.isArray(entries)) {
      books = entries
        .filter((e) => e && e.type === 'file' && typeof e.name === 'string' && e.name.endsWith('.json'))
        .map((e) => e.name.slice(0, -'.json'.length))
        .map((s) => normalizePublishSlug(s))
        .filter(Boolean)
        .sort()
        .reverse()
        .map((slug) => ({
          slug,
          url: `${cfg.siteBaseUrl}/${slug}.html`,
        }));
    }
  } catch (err) {
    if (err && err.status !== 404) throw err;
  }

  return {
    indexHtml,
    books,
    siteBaseUrl: cfg.siteBaseUrl,
  };
}

async function getPublishedBookFromGitHub(env, slug) {
  const cfg = await resolveGitHubConfig(env);
  const raw = await readGitHubTextFile(cfg, `content/books/${slug}.json`);
  if (typeof raw !== 'string') {
    const err = new Error('Published book not found');
    err.status = 404;
    throw err;
  }
  const parsed = JSON.parse(raw);
  return {
    slug,
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : slug,
    colorScheme: parsed.colorScheme === 'dark' ? 'dark' : 'light',
    classesCss: typeof parsed.classesCss === 'string' ? parsed.classesCss : '',
    bookHtml: typeof parsed.bookHtml === 'string' ? stripScriptTags(parsed.bookHtml) : '',
    url: `${cfg.siteBaseUrl}/${slug}.html`,
  };
}

async function saveIndexHtmlToGitHub(env, html) {
  const cfg = await resolveGitHubConfig(env);
  const normalized = stripScriptTags(html).replace(/\r\n/g, '\n').trimEnd() + '\n';
  const commitSha = await commitFilesToGitHub(
    cfg,
    [{ path: 'content/index.html', content: normalized }],
    'Update index'
  );
  return {
    path: 'content/index.html',
    url: `${cfg.siteBaseUrl}/`,
    commitSha,
  };
}

const PRIVATE_BOOKS_PREFIX = '_private_books/';
const WORKSPACE_PREFIX = '_workspace/';
const SITE_MANIFEST_KEY = '_site_manifest.json';
const MAX_CLOSED_MESSAGE_CHARS = 500;
const MAX_WORKSPACE_BOOKS_CHARS = 2_000_000;
const MAX_WORKSPACE_CLASSES_CHARS = 200_000;
const MAX_WORKSPACE_STORAGE_CHARS = 1_500_000;
const MAX_WORKSPACE_TRASH_CHARS = 500_000;
const MAX_WORKSPACE_REVISIONS = 25;
const VALID_WORKSPACE_REVISION_REASONS = new Set(['auto', 'manual', 'pre-restore', 'pre-sync']);

async function getPrivateBookCryptoKey(env) {
  const secret = (env.PRIVATE_BOOK_SECRET || env.GITHUB_TOKEN || '').trim();
  if (!secret) {
    const err = new Error('Private book encryption requires PRIVATE_BOOK_SECRET or GITHUB_TOKEN on the Worker');
    err.status = 500;
    throw err;
  }
  const keyMaterial = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`altcomics-private-book-v1:${secret}`)
  );
  return crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptPrivateBookPayload(env, payloadObj) {
  const key = await getPrivateBookCryptoKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payloadObj));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  );
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.byteLength);
  return combined;
}

async function decryptPrivateBookPayload(env, buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength <= 12) return null;
  const key = await getPrivateBookCryptoKey(env);
  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

async function readPrivateBook(env, slug) {
  const obj = await env.IMAGES_BUCKET.get(`${PRIVATE_BOOKS_PREFIX}${slug}.enc`);
  if (!obj) return null;
  const buf = await obj.arrayBuffer();
  return decryptPrivateBookPayload(env, buf);
}

function buildManifestEntryFromRecord(slug, record) {
  const releaseMs = record.releaseAt ? Date.parse(record.releaseAt) : NaN;
  const expiresMs = record.expiresAt ? Date.parse(record.expiresAt) : NaN;
  const hasWindow = Number.isFinite(releaseMs) && Number.isFinite(expiresMs) && expiresMs > releaseMs;
  const privateOnly = Boolean(record.privateOnly);
  const status =
    record.status === 'staged' || record.status === 'published' || record.status === 'private'
      ? record.status
      : privateOnly
        ? 'private'
        : hasWindow
          ? 'staged'
          : 'published';
  const countdown =
    typeof record.countdown === 'boolean'
      ? record.countdown
      : !privateOnly && status !== 'private' && hasWindow;
  const permanent = Boolean(record.permanent);
  const bookId =
    typeof record.bookId === 'string' && record.bookId.trim()
      ? record.bookId.trim().slice(0, 128)
      : null;
  return {
    slug: record.slug || slug,
    title: record.title || slug,
    bookId,
    status,
    countdown,
    permanent,
    privateOnly,
    releaseAt: hasWindow ? new Date(releaseMs).toISOString() : null,
    expiresAt: hasWindow ? new Date(expiresMs).toISOString() : null,
    closedMessage: typeof record.closedMessage === 'string' ? record.closedMessage : '',
    updatedAt: record.updatedAt || new Date().toISOString(),
  };
}

async function readSiteManifestWithEtag(env) {
  try {
    const obj = await env.IMAGES_BUCKET.get(SITE_MANIFEST_KEY);
    if (obj) {
      const parsed = await obj.json();
      if (parsed && typeof parsed === 'object' && parsed.books && typeof parsed.books === 'object') {
        if (!Array.isArray(parsed.hiddenStaticSlugs)) parsed.hiddenStaticSlugs = [];
        return { manifest: parsed, etag: obj.etag || null };
      }
    }
  } catch {}

  const manifest = { books: {}, hiddenStaticSlugs: [], updatedAt: new Date().toISOString() };
  try {
    const listed = await env.IMAGES_BUCKET.list({ prefix: PRIVATE_BOOKS_PREFIX, limit: 200 });
    for (const obj of listed.objects || []) {
      const key = obj && typeof obj.key === 'string' ? obj.key : '';
      if (!key.endsWith('.enc')) continue;
      const slug = normalizePublishSlug(key.slice(PRIVATE_BOOKS_PREFIX.length, -'.enc'.length));
      if (!slug) continue;
      try {
        const rec = await readPrivateBook(env, slug);
        if (rec) {
          manifest.books[slug] = buildManifestEntryFromRecord(slug, rec);
        }
      } catch {}
    }
    const saved = await saveSiteManifest(env, manifest);
    return { manifest, etag: saved && saved.etag ? saved.etag : null };
  } catch {}
  return { manifest, etag: null };
}

async function readSiteManifest(env) {
  const { manifest } = await readSiteManifestWithEtag(env);
  return manifest;
}

async function saveSiteManifest(env, manifest, onlyIf = null) {
  manifest.updatedAt = new Date().toISOString();
  const options = {
    httpMetadata: {
      contentType: 'application/json',
      cacheControl: 'private, no-store',
    },
  };
  if (onlyIf) options.onlyIf = onlyIf;
  return await env.IMAGES_BUCKET.put(SITE_MANIFEST_KEY, JSON.stringify(manifest), options);
}

async function updateSiteManifest(env, mutator) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { manifest, etag } = await readSiteManifestWithEtag(env);
    mutator(manifest);
    const onlyIf = etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' };
    const written = await saveSiteManifest(env, manifest, onlyIf);
    if (written !== null) return manifest;
  }
  const { manifest } = await readSiteManifestWithEtag(env);
  mutator(manifest);
  await saveSiteManifest(env, manifest);
  return manifest;
}

function evaluateBookAccess(record, nowMs) {
  const releaseMs = record.releaseAt ? Date.parse(record.releaseAt) : NaN;
  const expiresMs = record.expiresAt ? Date.parse(record.expiresAt) : NaN;
  const hasWindow = Number.isFinite(releaseMs) && Number.isFinite(expiresMs) && expiresMs > releaseMs;
  const privateOnly = Boolean(record.privateOnly) || record.status === 'private';
  const permanent = Boolean(record.permanent);
  const status =
    record.status === 'staged' || record.status === 'published' || record.status === 'private'
      ? record.status
      : privateOnly
        ? 'private'
        : hasWindow
          ? 'staged'
          : 'published';

  if (privateOnly || status === 'private') {
    return { effectiveStatus: 'closed', isPublic: false, isOpenWindow: false, releaseMs, expiresMs, hasWindow };
  }

  if (hasWindow) {
    if (nowMs < releaseMs) {
      return { effectiveStatus: 'scheduled', isPublic: false, isOpenWindow: false, releaseMs, expiresMs, hasWindow };
    }
    if (nowMs < expiresMs) {
      return { effectiveStatus: 'open', isPublic: true, isOpenWindow: true, releaseMs, expiresMs, hasWindow };
    }
    if (permanent) {
      return { effectiveStatus: 'permanent', isPublic: true, isOpenWindow: false, releaseMs, expiresMs, hasWindow };
    }
    return { effectiveStatus: 'closed', isPublic: false, isOpenWindow: false, releaseMs, expiresMs, hasWindow };
  }

  if (status === 'published') {
    return { effectiveStatus: 'permanent', isPublic: true, isOpenWindow: false, releaseMs, expiresMs, hasWindow };
  }

  return { effectiveStatus: 'closed', isPublic: false, isOpenWindow: false, releaseMs, expiresMs, hasWindow };
}

function noStoreJsonResponse(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(corsHeaders || {}),
    },
  });
}

export default {
  async fetch(request, env) {
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      if (!corsHeaders) return new Response('Origin not allowed', { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.headers.get('Origin') && !corsHeaders) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, null);
    }

    const url = new URL(request.url);

    // GET /site-index -> resolves active 24h release, synchronous countdown queue, or classic index issues
    if (request.method === 'GET' && url.pathname === '/site-index') {
      try {
        let isOwner = false;
        const authHeader = request.headers.get('Authorization');
        if (authHeader && authHeader.startsWith('Bearer ')) {
          try {
            const authCheck = await verifyFirebaseToken(authHeader, env.FIREBASE_PROJECT_ID);
            if (authCheck && authCheck.user && isEmailAllowed(authCheck.user, env) && hasAllowedEmailsConfigured(env)) {
              isOwner = true;
            }
          } catch {}
        }

        const manifest = await readSiteManifest(env);
        const nowMs = Date.now();
        const entries = Object.values(manifest.books || {});

        // 1. Check for any book currently in its 24h live index window (earliest release first)
        const openEntries = entries
          .map((e) => ({ entry: e, evalRes: evaluateBookAccess(e, nowMs) }))
          .filter(({ evalRes }) => evalRes.isOpenWindow)
          .sort((a, b) => a.evalRes.releaseMs - b.evalRes.releaseMs);

        if (openEntries.length > 0) {
          const active = openEntries[0].entry;
          const record = await readPrivateBook(env, active.slug);
          if (record && typeof record.bookHtml === 'string' && record.bookHtml.trim()) {
            return noStoreJsonResponse(
              {
                mode: 'book',
                isOwner,
                slug: active.slug,
                title: record.title || active.title || active.slug,
                releaseAt: active.releaseAt,
                expiresAt: active.expiresAt,
                countdown: Boolean(active.countdown),
                permanent: Boolean(active.permanent),
                colorScheme: record.colorScheme === 'dark' ? 'dark' : 'light',
                classesCss: typeof record.classesCss === 'string' ? record.classesCss : '',
                bookHtml: stripScriptTags(record.bookHtml),
                serverNow: new Date(nowMs).toISOString(),
              },
              200,
              corsHeaders
            );
          }
        }

        // 2. Otherwise, check upcoming books with countdown enabled (earliest first -> synchronous queue)
        const countdownQueue = entries
          .map((e) => ({ entry: e, evalRes: evaluateBookAccess(e, nowMs) }))
          .filter(
            ({ entry, evalRes }) =>
              evalRes.effectiveStatus === 'scheduled' &&
              Boolean(entry.countdown) &&
              Number.isFinite(evalRes.releaseMs) &&
              nowMs < evalRes.releaseMs
          )
          .sort((a, b) => a.evalRes.releaseMs - b.evalRes.releaseMs);

        if (countdownQueue.length > 0) {
          const next = countdownQueue[0].entry;
          const timedNoticeHtml =
            typeof manifest.timedNoticeHtml === 'string' ? stripScriptTags(manifest.timedNoticeHtml) : '';
          return noStoreJsonResponse(
            {
              mode: 'countdown',
              isOwner,
              slug: next.slug,
              title: next.title || next.slug,
              releaseAt: next.releaseAt,
              expiresAt: next.expiresAt,
              countdown: true,
              permanent: Boolean(next.permanent),
              timedNoticeHtml,
              serverNow: new Date(nowMs).toISOString(),
            },
            200,
            corsHeaders
          );
        }

        // 3. Otherwise, revert to classic index with all permanently public issues
        const issues = [];
        const hiddenSlugs = new Set(Array.isArray(manifest.hiddenStaticSlugs) ? manifest.hiddenStaticSlugs : []);
        for (const entry of entries) {
          const evalRes = evaluateBookAccess(entry, nowMs);
          if (evalRes.effectiveStatus === 'permanent') {
            issues.push({
              slug: entry.slug,
              title: entry.title || entry.slug,
              source: 'worker',
            });
          } else if (entry.status === 'private' || entry.privateOnly || evalRes.effectiveStatus === 'closed') {
            hiddenSlugs.add(entry.slug);
          }
        }

        issues.sort((a, b) => String(b.title || b.slug).localeCompare(String(a.title || a.slug), undefined, { numeric: true }));

        return noStoreJsonResponse(
          {
            mode: 'index',
            issues,
            hiddenSlugs: Array.from(hiddenSlugs),
            serverNow: new Date(nowMs).toISOString(),
          },
          200,
          corsHeaders
        );
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to resolve site index' },
          502,
          corsHeaders
        );
      }
    }

    // GET /public-book/<slug> -> time-gated or permanent public access; owner can always preview/view when signed in
    if (request.method === 'GET' && url.pathname.startsWith('/public-book/')) {
      let rawSlug;
      try {
        rawSlug = decodeURIComponent(url.pathname.slice('/public-book/'.length));
      } catch {
        return noStoreJsonResponse({ error: 'Invalid slug' }, 400, corsHeaders);
      }
      const slug = normalizePublishSlug(rawSlug);
      if (!slug) {
        return noStoreJsonResponse({ error: 'Invalid slug' }, 400, corsHeaders);
      }

      let isOwner = false;
      const authHeader = request.headers.get('Authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const authCheck = await verifyFirebaseToken(authHeader, env.FIREBASE_PROJECT_ID);
          if (authCheck && authCheck.user && isEmailAllowed(authCheck.user, env) && hasAllowedEmailsConfigured(env)) {
            isOwner = true;
          }
        } catch {}
      }

      try {
        const record = await readPrivateBook(env, slug);
        if (!record) {
          return noStoreJsonResponse({ status: 'missing', slug }, 404, corsHeaders);
        }

        const nowMs = Date.now();
        const evalRes = evaluateBookAccess(record, nowMs);
        const status = evalRes.effectiveStatus;

        const baseMeta = {
          status,
          slug: record.slug || slug,
          title: record.title || slug,
          releaseAt: record.releaseAt || null,
          expiresAt: record.expiresAt || null,
          countdown: Boolean(record.countdown),
          permanent: Boolean(record.permanent),
          serverNow: new Date(nowMs).toISOString(),
          closedMessage: record.closedMessage || '',
        };

        if (evalRes.isPublic || isOwner) {
          return noStoreJsonResponse(
            {
              ...baseMeta,
              isOwner,
              colorScheme: record.colorScheme === 'dark' ? 'dark' : 'light',
              classesCss: typeof record.classesCss === 'string' ? record.classesCss : '',
              bookHtml: typeof record.bookHtml === 'string' ? stripScriptTags(record.bookHtml) : '',
            },
            200,
            corsHeaders
          );
        }

        return noStoreJsonResponse(baseMeta, 200, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load book' },
          502,
          corsHeaders
        );
      }
    }

    const authResult = await verifyFirebaseToken(
      request.headers.get('Authorization'),
      env.FIREBASE_PROJECT_ID
    );
    if (!authResult || !authResult.user) {
      return jsonResponse(
        { error: 'Unauthorized', reason: authResult ? authResult.error : 'unknown' },
        401,
        corsHeaders
      );
    }
    const user = authResult.user;
    if (!isEmailAllowed(user, env)) {
      return jsonResponse({ error: 'Forbidden' }, 403, corsHeaders);
    }

    const uid = user.sub;

    // GET /usage -> returns R2 storage, Class A writes, and Class B reads
    if (request.method === 'GET' && url.pathname === '/usage') {
      try {
        const report = await getR2UsageReport(env);
        return jsonResponse(report, 200, corsHeaders);
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load usage' },
          502,
          corsHeaders
        );
      }
    }

    // GET /workspace -> loads encrypted single-file workspace snapshot from R2
    if (request.method === 'GET' && url.pathname === '/workspace') {
      try {
        const key = `${WORKSPACE_PREFIX}${uid}/workspace.enc`;
        const obj = await env.IMAGES_BUCKET.get(key);
        if (!obj) {
          return noStoreJsonResponse({ exists: false, data: null }, 200, corsHeaders);
        }
        const buf = await obj.arrayBuffer();
        const data = await decryptPrivateBookPayload(env, buf);
        if (!data || typeof data !== 'object') {
          return noStoreJsonResponse({ exists: false, data: null }, 200, corsHeaders);
        }
        return noStoreJsonResponse({ exists: true, data }, 200, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load workspace' },
          502,
          corsHeaders
        );
      }
    }

    // POST /workspace -> saves encrypted single-file workspace snapshot to R2 (1 Class A op regardless of size)
    if (request.method === 'POST' && url.pathname === '/workspace') {
      let body;
      try {
        body = await request.json();
      } catch {
        return noStoreJsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }

      const booksHtml =
        typeof body?.booksHtml === 'string' ? body.booksHtml.slice(0, MAX_WORKSPACE_BOOKS_CHARS) : '';
      const classesHtml =
        typeof body?.classesHtml === 'string' ? body.classesHtml.slice(0, MAX_WORKSPACE_CLASSES_CHARS) : '';
      const storageHtml =
        typeof body?.storageHtml === 'string' ? body.storageHtml.slice(0, MAX_WORKSPACE_STORAGE_CHARS) : '';
      const trashHtml =
        typeof body?.trashHtml === 'string' ? body.trashHtml.slice(0, MAX_WORKSPACE_TRASH_CHARS) : '';
      const colorScheme = body?.colorScheme === 'dark' ? 'dark' : 'light';
      const nowMs = Date.now();

      const record = {
        ownerId: uid,
        booksHtml,
        classesHtml,
        storageHtml,
        trashHtml,
        colorScheme,
        updatedAtMs: nowMs,
        updatedAt: new Date(nowMs).toISOString(),
      };

      try {
        const encrypted = await encryptPrivateBookPayload(env, record);
        const key = `${WORKSPACE_PREFIX}${uid}/workspace.enc`;
        await env.IMAGES_BUCKET.put(key, encrypted, {
          httpMetadata: {
            contentType: 'application/octet-stream',
            cacheControl: 'private, no-store',
          },
          customMetadata: {
            ownerId: uid,
            type: 'workspace',
          },
        });
        bucketUsageCache.bytes = null;
        return noStoreJsonResponse({ saved: true, updatedAtMs: nowMs }, 200, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to save workspace' },
          502,
          corsHeaders
        );
      }
    }

    // GET /workspace/revisions -> lists encrypted backup snapshots from R2
    if (request.method === 'GET' && url.pathname === '/workspace/revisions') {
      try {
        const rawLimit = Number(url.searchParams.get('limit') || MAX_WORKSPACE_REVISIONS);
        const maxCount = Math.max(1, Math.min(50, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : MAX_WORKSPACE_REVISIONS));
        const revPrefix = `${WORKSPACE_PREFIX}${uid}/revisions/`;
        const listed = await env.IMAGES_BUCKET.list({ prefix: revPrefix, limit: 100 });
        const keys = (listed.objects || [])
          .map((o) => (o && typeof o.key === 'string' ? o.key : ''))
          .filter((k) => k.startsWith(revPrefix) && k.endsWith('.enc'))
          .sort();

        const selectedKeys = keys.slice(0, maxCount);
        const revisions = [];
        for (const k of selectedKeys) {
          try {
            const obj = await env.IMAGES_BUCKET.get(k);
            if (!obj) continue;
            const data = await decryptPrivateBookPayload(env, await obj.arrayBuffer());
            if (!data || typeof data !== 'object') continue;
            const id = k.slice(revPrefix.length, -'.enc'.length);
            revisions.push({
              id,
              booksHtml: typeof data.booksHtml === 'string' ? data.booksHtml : '',
              classesHtml: typeof data.classesHtml === 'string' ? data.classesHtml : '',
              storageHtml: typeof data.storageHtml === 'string' ? data.storageHtml : '',
              trashHtml: typeof data.trashHtml === 'string' ? data.trashHtml : '',
              colorScheme: data.colorScheme === 'dark' ? 'dark' : 'light',
              reason: VALID_WORKSPACE_REVISION_REASONS.has(data.reason) ? data.reason : 'auto',
              bookCount: Number.isFinite(Number(data.bookCount)) ? Math.max(0, Math.floor(Number(data.bookCount))) : 0,
              imageCount: Number.isFinite(Number(data.imageCount)) ? Math.max(0, Math.floor(Number(data.imageCount))) : 0,
              createdAtMs: Number.isFinite(Number(data.createdAtMs)) ? Number(data.createdAtMs) : 0,
            });
          } catch (_) {}
        }
        revisions.sort((a, b) => {
          if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
          return a.id.localeCompare(b.id);
        });
        return noStoreJsonResponse({ revisions }, 200, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to list revisions' },
          502,
          corsHeaders
        );
      }
    }

    // POST /workspace/revisions -> writes encrypted backup snapshot to R2 and prunes old revisions (free deletes)
    if (request.method === 'POST' && url.pathname === '/workspace/revisions') {
      let body;
      try {
        body = await request.json();
      } catch {
        return noStoreJsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }

      const nowMs = Date.now();
      const revTs = String(Math.max(0, 9999999999999 - nowMs)).padStart(13, '0');
      const randBytes = crypto.getRandomValues(new Uint8Array(6));
      const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
      let rand = '';
      for (let i = 0; i < randBytes.length; i++) rand += chars[randBytes[i] % chars.length];
      const revId = `rev_${revTs}_${rand}`;

      const record = {
        id: revId,
        ownerId: uid,
        booksHtml:
          typeof body?.booksHtml === 'string' ? body.booksHtml.slice(0, MAX_WORKSPACE_BOOKS_CHARS) : '',
        classesHtml:
          typeof body?.classesHtml === 'string' ? body.classesHtml.slice(0, MAX_WORKSPACE_CLASSES_CHARS) : '',
        storageHtml:
          typeof body?.storageHtml === 'string' ? body.storageHtml.slice(0, MAX_WORKSPACE_STORAGE_CHARS) : '',
        trashHtml:
          typeof body?.trashHtml === 'string' ? body.trashHtml.slice(0, MAX_WORKSPACE_TRASH_CHARS) : '',
        colorScheme: body?.colorScheme === 'dark' ? 'dark' : 'light',
        reason: VALID_WORKSPACE_REVISION_REASONS.has(body?.reason) ? body.reason : 'auto',
        bookCount: Number.isFinite(Number(body?.bookCount)) ? Math.max(0, Math.min(500, Math.floor(Number(body.bookCount)))) : 0,
        imageCount: Number.isFinite(Number(body?.imageCount)) ? Math.max(0, Math.min(5000, Math.floor(Number(body.imageCount)))) : 0,
        createdAtMs: nowMs,
      };

      try {
        const revPrefix = `${WORKSPACE_PREFIX}${uid}/revisions/`;
        const encrypted = await encryptPrivateBookPayload(env, record);
        await env.IMAGES_BUCKET.put(`${revPrefix}${revId}.enc`, encrypted, {
          httpMetadata: {
            contentType: 'application/octet-stream',
            cacheControl: 'private, no-store',
          },
          customMetadata: {
            ownerId: uid,
            type: 'workspace-revision',
          },
        });

        // Prune older revisions beyond MAX_WORKSPACE_REVISIONS (R2 deletes are free)
        try {
          const listed = await env.IMAGES_BUCKET.list({ prefix: revPrefix, limit: 100 });
          const keys = (listed.objects || [])
            .map((o) => (o && typeof o.key === 'string' ? o.key : ''))
            .filter((k) => k.startsWith(revPrefix) && k.endsWith('.enc'))
            .sort();
          if (keys.length > MAX_WORKSPACE_REVISIONS) {
            const toDelete = keys.slice(MAX_WORKSPACE_REVISIONS);
            await Promise.all(toDelete.map((k) => env.IMAGES_BUCKET.delete(k).catch(() => {})));
          }
        } catch (_) {}

        bucketUsageCache.bytes = null;
        return noStoreJsonResponse({ id: revId, createdAtMs: nowMs }, 201, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to save revision' },
          502,
          corsHeaders
        );
      }
    }

    // DELETE /workspace/revisions/<revId> -> deletes a single backup revision from R2 (free on R2)
    if (request.method === 'DELETE' && url.pathname.startsWith('/workspace/revisions/')) {
      let revId;
      try {
        revId = decodeURIComponent(url.pathname.slice('/workspace/revisions/'.length));
      } catch {
        return noStoreJsonResponse({ error: 'Invalid revision ID' }, 400, corsHeaders);
      }
      if (!UID_RE.test(revId)) {
        return noStoreJsonResponse({ error: 'Invalid revision ID' }, 400, corsHeaders);
      }
      try {
        await env.IMAGES_BUCKET.delete(`${WORKSPACE_PREFIX}${uid}/revisions/${revId}.enc`);
        bucketUsageCache.bytes = null;
        return noStoreJsonResponse({ deleted: revId }, 200, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to delete revision' },
          502,
          corsHeaders
        );
      }
    }

    async function storeImageInBucket(bytes, contentType, ext, originalName = '') {
      const maxBucketBytes = getMaxBucketBytes(env);
      if (maxBucketBytes > 0) {
        const usedBytes = await getBucketUsedBytes(env.IMAGES_BUCKET);
        if (usedBytes + bytes.byteLength > maxBucketBytes) {
          return jsonResponse({ error: 'Storage ceiling reached' }, 507, corsHeaders);
        }
      }

      const filename = `${crypto.randomUUID()}.${ext}`;
      const key = `${uid}/${filename}`;
      const cleanOriginalName =
        typeof originalName === 'string'
          ? originalName.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
          : '';
      const customMetadata = cleanOriginalName
        ? { ownerId: uid, originalName: cleanOriginalName }
        : { ownerId: uid };

      await env.IMAGES_BUCKET.put(key, bytes, {
        httpMetadata: {
          contentType,
          cacheControl: 'public, max-age=31536000, immutable',
        },
        customMetadata,
      });

      if (bucketUsageCache.bytes !== null) {
        bucketUsageCache.bytes += bytes.byteLength;
      }

      const baseUrl = (env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      return jsonResponse({ key, url: `${baseUrl}/${key}` }, 201, corsHeaders);
    }

    // POST /upload -> stores image bytes at <uid>/<uuid>.<ext> in R2
    if (request.method === 'POST' && url.pathname === '/upload') {
      const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      const ext = EXT_BY_MIME[contentType];
      if (!ext) {
        return jsonResponse({ error: 'Unsupported image content type' }, 415, corsHeaders);
      }

      const contentLength = Number(request.headers.get('Content-Length') || 0);
      if (contentLength > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'Image exceeds 15 MB limit' }, 413, corsHeaders);
      }

      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'Invalid image size' }, 413, corsHeaders);
      }

      const originalName = url.searchParams.get('filename') || '';
      return storeImageInBucket(bytes, contentType, ext, originalName);
    }

    // POST /upload-url -> fetches a remote image URL server-side and stores it in R2
    if (request.method === 'POST' && url.pathname === '/upload-url') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }

      const remoteUrl = body && typeof body.url === 'string' ? body.url.trim() : '';
      const fetched = await fetchExternalImageBytes(remoteUrl, env.PUBLIC_BASE_URL);
      if (fetched.error) {
        return jsonResponse({ error: fetched.error }, fetched.status, corsHeaders);
      }

      return storeImageInBucket(fetched.bytes, fetched.contentType, fetched.ext);
    }

    // GET /images -> lists the signed-in user's own images in R2 under <uid>/
    if (request.method === 'GET' && url.pathname === '/images') {
      try {
        const baseUrl = (env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
        const prefix = `${uid}/`;
        const images = [];
        let cursor;
        let truncated = false;
        const maxPages = 10;

        for (let page = 0; page < maxPages; page++) {
          const listed = await env.IMAGES_BUCKET.list({
            prefix,
            cursor,
            limit: 1000,
            include: ['customMetadata'],
          });
          for (const obj of listed.objects || []) {
            const key = obj && typeof obj.key === 'string' ? obj.key : '';
            const segments = key.split('/');
            if (segments.length !== 2 || segments[0] !== uid || !FILE_RE.test(segments[1])) {
              continue;
            }
            const uploadedMs =
              obj.uploaded instanceof Date
                ? obj.uploaded.getTime()
                : obj.uploaded
                  ? Date.parse(obj.uploaded) || 0
                  : 0;
            const originalName =
              obj && obj.customMetadata && typeof obj.customMetadata.originalName === 'string'
                ? obj.customMetadata.originalName
                : '';
            images.push({
              key,
              url: baseUrl ? `${baseUrl}/${key}` : key,
              size: Number(obj.size || 0),
              uploaded: uploadedMs,
              filename: originalName,
            });
          }
          if (!listed.truncated) {
            truncated = false;
            break;
          }
          truncated = true;
          cursor = listed.cursor;
        }

        images.sort((a, b) => {
          if (a.uploaded !== b.uploaded) return a.uploaded - b.uploaded;
          if (a.filename && b.filename && a.filename !== b.filename) {
            return a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' });
          }
          return a.key.localeCompare(b.key);
        });

        return jsonResponse({ images, truncated }, 200, corsHeaders);
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to list images' },
          502,
          corsHeaders
        );
      }
    }

    // DELETE /images/<uid>/<filename> -> only lets the owner delete their own image
    if (request.method === 'DELETE' && url.pathname.startsWith('/images/')) {
      let key;
      try {
        key = decodeURIComponent(url.pathname.slice('/images/'.length));
      } catch {
        return jsonResponse({ error: 'Invalid path' }, 400, corsHeaders);
      }
      const segments = key.split('/');
      if (segments.length !== 2 || segments[0] !== uid || !FILE_RE.test(segments[1])) {
        return jsonResponse({ error: 'Forbidden' }, 403, corsHeaders);
      }

      await env.IMAGES_BUCKET.delete(key);
      bucketUsageCache.bytes = null;
      return jsonResponse({ deleted: key }, 200, corsHeaders);
    }

    // GET /published -> returns content/index.html and list of published book slugs
    if (request.method === 'GET' && url.pathname === '/published') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }
      try {
        const result = await listPublishedSiteContent(env);
        return jsonResponse(result, 200, corsHeaders);
      } catch (err) {
        const status = err && typeof err.status === 'number' && err.status >= 400 ? err.status : 502;
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load published site content' },
          status >= 500 ? 502 : status,
          corsHeaders
        );
      }
    }

    // GET /published/<slug> -> returns content/books/<slug>.json for editing in the app
    if (request.method === 'GET' && url.pathname.startsWith('/published/')) {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }
      let rawSlug;
      try {
        rawSlug = decodeURIComponent(url.pathname.slice('/published/'.length));
      } catch {
        return jsonResponse({ error: 'Invalid slug' }, 400, corsHeaders);
      }
      const slug = normalizePublishSlug(rawSlug);
      if (!slug) {
        return jsonResponse({ error: 'Invalid slug' }, 400, corsHeaders);
      }
      try {
        const book = await getPublishedBookFromGitHub(env, slug);
        return jsonResponse(book, 200, corsHeaders);
      } catch (err) {
        const status = err && typeof err.status === 'number' && err.status >= 400 ? err.status : 502;
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load published book' },
          status >= 500 ? 502 : status,
          corsHeaders
        );
      }
    }

    // POST /index -> updates content/index.html via GitHub API
    if (request.method === 'POST' && url.pathname === '/index') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }
      const html = body && typeof body.html === 'string' ? body.html : null;
      if (html === null || html.length > MAX_INDEX_HTML_BYTES) {
        return jsonResponse({ error: 'Index HTML is invalid or exceeds size limit' }, 400, corsHeaders);
      }
      try {
        const result = await saveIndexHtmlToGitHub(env, html);
        return jsonResponse(result, 200, corsHeaders);
      } catch (err) {
        const status = err && typeof err.status === 'number' && err.status >= 400 ? err.status : 502;
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to save index' },
          status >= 500 ? 502 : status,
          corsHeaders
        );
      }
    }

    // POST /site-notice -> saves custom timed-notice HTML into the R2 site manifest (empty resets to default)
    if (request.method === 'POST' && url.pathname === '/site-notice') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }
      const rawHtml = body && typeof body.html === 'string' ? body.html : null;
      if (rawHtml === null || rawHtml.length > MAX_TIMED_NOTICE_BYTES) {
        return jsonResponse({ error: 'Timed notice HTML is invalid or exceeds size limit' }, 400, corsHeaders);
      }
      const sanitized = stripScriptTags(rawHtml);
      const hasVisibleContent = sanitized.replace(/<br\s*\/?>/gi, '').replace(/&nbsp;/gi, ' ').trim().length > 0;
      const storedHtml = hasVisibleContent ? sanitized : '';
      try {
        await updateSiteManifest(env, (manifest) => {
          manifest.timedNoticeHtml = storedHtml;
        });
        return noStoreJsonResponse({ ok: true, timedNoticeHtml: storedHtml }, 200, corsHeaders);
      } catch (err) {
        return noStoreJsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to save timed notice' },
          502,
          corsHeaders
        );
      }
    }

    // POST /publish -> commits content/books/<slug>.json and inserts link into content/index.html via GitHub API
    if (request.method === 'POST' && url.pathname === '/publish') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Publishing requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }

      const slug = normalizePublishSlug(body && body.slug);
      if (!slug) {
        return jsonResponse(
          { error: 'Invalid URL slug (use letters, numbers, hyphens, or underscores)' },
          400,
          corsHeaders
        );
      }

      const rawBookHtml = body && typeof body.bookHtml === 'string' ? body.bookHtml : '';
      const bookHtml = stripScriptTags(rawBookHtml);
      const classesCss = body && typeof body.classesCss === 'string' ? body.classesCss : '';
      const colorScheme = body && body.colorScheme === 'dark' ? 'dark' : 'light';
      const title =
        body && typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 120)
          : slug;

      if (!bookHtml || bookHtml.length > MAX_PUBLISH_HTML_BYTES) {
        return jsonResponse({ error: 'Book HTML is empty or exceeds size limit' }, 413, corsHeaders);
      }
      if (classesCss.length > MAX_PUBLISH_CSS_BYTES) {
        return jsonResponse({ error: 'Styles exceed size limit' }, 413, corsHeaders);
      }

      try {
        const result = await publishBookToGitHub(env, {
          slug,
          title,
          bookHtml,
          classesCss,
          colorScheme,
        });
        return jsonResponse(result, 200, corsHeaders);
      } catch (err) {
        const status = err && typeof err.status === 'number' && err.status >= 400 ? err.status : 502;
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Publish failed' },
          status >= 500 ? 502 : status,
          corsHeaders
        );
      }
    }

    // POST /timed-publish -> stores AES-256-GCM encrypted staged, published, or private book in R2 and updates site manifest
    if (request.method === 'POST' && url.pathname === '/timed-publish') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Publishing requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }

      const slug = normalizePublishSlug(body && body.slug);
      if (!slug) {
        return jsonResponse(
          { error: 'Invalid URL slug (use letters, numbers, hyphens, or underscores)' },
          400,
          corsHeaders
        );
      }

      const rawBookHtml = body && typeof body.bookHtml === 'string' ? body.bookHtml : '';
      const bookHtml = stripScriptTags(rawBookHtml);
      const classesCss = body && typeof body.classesCss === 'string' ? body.classesCss : '';
      const colorScheme = body && body.colorScheme === 'dark' ? 'dark' : 'light';
      const title =
        body && typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 120)
          : slug;
      const rawStatus = body && typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
      const privateOnly = Boolean(body && body.privateOnly) || rawStatus === 'private';
      const permanent = Boolean(body && body.permanent);
      const closedMessage =
        body && typeof body.closedMessage === 'string'
          ? body.closedMessage.trim().slice(0, MAX_CLOSED_MESSAGE_CHARS)
          : '';

      let releaseAt = null;
      let expiresAt = null;
      const relRaw = body && typeof body.releaseAt === 'string' ? body.releaseAt.trim() : '';
      const expRaw = body && typeof body.expiresAt === 'string' ? body.expiresAt.trim() : '';
      if (relRaw && expRaw) {
        const relMs = Date.parse(relRaw);
        const expMs = Date.parse(expRaw);
        if (!Number.isFinite(relMs) || !Number.isFinite(expMs) || expMs <= relMs) {
          return jsonResponse({ error: 'Invalid releaseAt / expiresAt window' }, 400, corsHeaders);
        }
        releaseAt = new Date(relMs).toISOString();
        expiresAt = new Date(expMs).toISOString();
      }

      const status =
        rawStatus === 'staged' || rawStatus === 'published' || rawStatus === 'private'
          ? rawStatus
          : privateOnly
            ? 'private'
            : releaseAt && expiresAt
              ? 'staged'
              : 'published';

      if (status === 'staged' && (!releaseAt || !expiresAt)) {
        return jsonResponse({ error: 'Staged books require a valid releaseAt / expiresAt window' }, 400, corsHeaders);
      }

      const countdown =
        status === 'private'
          ? false
          : typeof (body && body.countdown) === 'boolean'
            ? Boolean(body.countdown)
            : Boolean(releaseAt && expiresAt);

      if (!bookHtml || bookHtml.length > MAX_PUBLISH_HTML_BYTES) {
        return jsonResponse({ error: 'Book HTML is empty or exceeds size limit' }, 413, corsHeaders);
      }
      if (classesCss.length > MAX_PUBLISH_CSS_BYTES) {
        return jsonResponse({ error: 'Styles exceed size limit' }, 413, corsHeaders);
      }

      const previousSlug =
        body && typeof body.previousSlug === 'string'
          ? normalizePublishSlug(body.previousSlug)
          : null;
      const incomingBookId =
        body && typeof body.bookId === 'string' && body.bookId.trim()
          ? body.bookId.trim().slice(0, 128)
          : null;

      try {
        const currentManifest = await readSiteManifest(env);
        const existingBookEntry =
          currentManifest && currentManifest.books
            ? Object.entries(currentManifest.books).find(
                ([k]) => k.toLowerCase() === slug.toLowerCase()
              )?.[1] || null
            : null;
        if (
          existingBookEntry &&
          existingBookEntry.bookId &&
          incomingBookId &&
          existingBookEntry.bookId !== incomingBookId
        ) {
          return jsonResponse(
            { error: 'Another book already uses this title' },
            409,
            corsHeaders
          );
        }

        const prevManifestEntry =
          previousSlug && previousSlug !== slug && currentManifest && currentManifest.books
            ? currentManifest.books[previousSlug] || null
            : null;
        const canDeletePrevious =
          Boolean(previousSlug && previousSlug !== slug) &&
          (!prevManifestEntry ||
            !prevManifestEntry.bookId ||
            !incomingBookId ||
            prevManifestEntry.bookId === incomingBookId);

        const resolvedBookId =
          incomingBookId || (existingBookEntry && existingBookEntry.bookId) || null;
        const updatedAt = new Date().toISOString();
        const payloadObj = {
          slug,
          title,
          bookId: resolvedBookId,
          colorScheme,
          classesCss,
          bookHtml,
          status,
          countdown,
          permanent: status === 'published' && !releaseAt ? true : permanent,
          privateOnly,
          releaseAt,
          expiresAt,
          closedMessage,
          updatedAt,
        };
        const encrypted = await encryptPrivateBookPayload(env, payloadObj);

        const key = `${PRIVATE_BOOKS_PREFIX}${slug}.enc`;
        await env.IMAGES_BUCKET.put(key, encrypted, {
          httpMetadata: {
            contentType: 'application/octet-stream',
            cacheControl: 'private, no-store',
          },
        });

        if (canDeletePrevious) {
          await env.IMAGES_BUCKET.delete(`${PRIVATE_BOOKS_PREFIX}${previousSlug}.enc`).catch(() => {});
        }
        await updateSiteManifest(env, (manifest) => {
          if (canDeletePrevious) {
            delete manifest.books[previousSlug];
          }
          manifest.books[slug] = buildManifestEntryFromRecord(slug, payloadObj);
          manifest.hiddenStaticSlugs = (manifest.hiddenStaticSlugs || []).filter((s) => s !== slug);
        });
        bucketUsageCache.bytes = null;

        const siteBaseUrl = (env.SITE_BASE_URL || 'https://altcomics.org')
          .trim()
          .replace(/^["']|["']$/g, '')
          .replace(/\/+$/, '');

        const publishedUrl =
          !privateOnly && releaseAt && expiresAt
            ? `${siteBaseUrl}/`
            : `${siteBaseUrl}/?book=${encodeURIComponent(slug)}`;

        return noStoreJsonResponse(
          {
            slug,
            status: payloadObj.status,
            countdown: payloadObj.countdown,
            permanent: payloadObj.permanent,
            privateOnly: payloadObj.privateOnly,
            releaseAt,
            expiresAt,
            url: publishedUrl,
          },
          200,
          corsHeaders
        );
      } catch (err) {
        const statusCode = err && typeof err.status === 'number' && err.status >= 400 ? err.status : 502;
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Timed publish failed' },
          statusCode >= 500 ? 502 : statusCode,
          corsHeaders
        );
      }
    }

    // POST /book-unpublish -> removes a book from R2 & manifest (and hides static slug if applicable)
    if (request.method === 'POST' && url.pathname === '/book-unpublish') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
      }

      const slug = normalizePublishSlug(body && body.slug);
      if (!slug) {
        return jsonResponse({ error: 'Invalid slug' }, 400, corsHeaders);
      }

      try {
        await env.IMAGES_BUCKET.delete(`${PRIVATE_BOOKS_PREFIX}${slug}.enc`).catch(() => {});
        await updateSiteManifest(env, (manifest) => {
          delete manifest.books[slug];
          if (!Array.isArray(manifest.hiddenStaticSlugs)) manifest.hiddenStaticSlugs = [];
          if (!manifest.hiddenStaticSlugs.includes(slug)) {
            manifest.hiddenStaticSlugs.push(slug);
          }
        });
        bucketUsageCache.bytes = null;
        return noStoreJsonResponse({ unpublished: slug }, 200, corsHeaders);
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unpublish failed' },
          502,
          corsHeaders
        );
      }
    }

    // GET /book-statuses -> returns manifest book statuses for admin editor sync
    if (request.method === 'GET' && url.pathname === '/book-statuses') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }
      try {
        const manifest = await readSiteManifest(env);
        return noStoreJsonResponse(
          {
            books: manifest.books || {},
            hiddenStaticSlugs: manifest.hiddenStaticSlugs || [],
            serverNow: new Date().toISOString(),
          },
          200,
          corsHeaders
        );
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load book statuses' },
          502,
          corsHeaders
        );
      }
    }

    // GET /private-books -> lists timed/private slugs owned by admin
    if (request.method === 'GET' && url.pathname === '/private-books') {
      if (!hasAllowedEmailsConfigured(env)) {
        return jsonResponse(
          { error: 'Site management requires ALLOWED_EMAILS to be configured on the Worker' },
          403,
          corsHeaders
        );
      }
      try {
        const listed = await env.IMAGES_BUCKET.list({ prefix: PRIVATE_BOOKS_PREFIX, limit: 200 });
        const slugs = (listed.objects || [])
          .map((o) => (o && typeof o.key === 'string' ? o.key.slice(PRIVATE_BOOKS_PREFIX.length) : ''))
          .filter((name) => name.endsWith('.enc'))
          .map((name) => normalizePublishSlug(name.slice(0, -'.enc'.length)))
          .filter(Boolean)
          .sort()
          .reverse();
        return noStoreJsonResponse({ books: slugs.map((slug) => ({ slug })) }, 200, corsHeaders);
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to list private books' },
          502,
          corsHeaders
        );
      }
    }

    return jsonResponse({ error: 'Not found' }, 404, corsHeaders);
  },
};
