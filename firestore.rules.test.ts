/**
 * Security Rules Verification Spec for /workspaces/{userId} and /shares/{shareId}.
 * Documents the 12 Dirty Dozen adversarial test cases verified against firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Cross-User Workspace Read',
    operation: 'get',
    path: '/workspaces/victimUid',
    auth: { uid: 'attackerUid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Workspace Collection Scraping',
    operation: 'list',
    path: '/workspaces',
    auth: { uid: 'attackerUid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Share Collection Scraping',
    operation: 'list',
    path: '/shares',
    auth: { uid: 'attackerUid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified Email Write',
    operation: 'create',
    path: '/workspaces/userA',
    auth: { uid: 'userA', email_verified: false },
    payload: {
      ownerId: 'userA',
      booksHtml: '',
      classesHtml: '',
      colorScheme: 'light',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity Spoofing on Workspace Create',
    operation: 'create',
    path: '/workspaces/userA',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'victimUid',
      booksHtml: '',
      classesHtml: '',
      colorScheme: 'light',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow Field Injection on Create',
    operation: 'create',
    path: '/workspaces/userA',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      booksHtml: '',
      classesHtml: '',
      colorScheme: 'light',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Shadow Field Injection on Update',
    operation: 'update',
    path: '/workspaces/userA',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      role: 'admin',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable Field Tampering on Share Update',
    operation: 'update',
    path: '/shares/share_1234567890abcd',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userB',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client-Forged Timestamp',
    operation: 'create',
    path: '/shares/share_1234567890abcd',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      title: 'Book',
      bookHtml: '<div class="book"></div>',
      classesCss: '',
      colorScheme: 'light',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Cross-User Share Overwrite',
    operation: 'update',
    path: '/shares/share_1234567890abcd',
    auth: { uid: 'attackerUid', email_verified: true },
    payload: {
      bookHtml: '<div class="book">pwned</div>',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value Poisoning on colorScheme and booksHtml',
    operation: 'update',
    path: '/workspaces/userA',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      colorScheme: 'sepia',
      booksHtml: 'x'.repeat(500001),
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'ID Poisoning with Invalid Characters',
    operation: 'create',
    path: '/shares/bad$id..with..chars',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      title: 'Book',
      bookHtml: '<div class="book"></div>',
      classesCss: '',
      colorScheme: 'light',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Revision Mutation Attempt',
    operation: 'update',
    path: '/workspaces/userA/revisions/rev_1234567890',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      booksHtml: '<div class="book">tampered</div>',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Cross-User Revision List Attempt',
    operation: 'list',
    path: '/workspaces/victimUid/revisions',
    auth: { uid: 'attackerUid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 15,
    name: 'Invalid Workspace Section ID',
    operation: 'create',
    path: '/workspaces/userA/sections/arbitrary',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      html: '<div>bad</div>',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 16,
    name: 'Oversized Split Book Shadow Payload',
    operation: 'create',
    path: '/workspaces/userA/books/book_1',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      html: 'x'.repeat(400001),
      extra: true,
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expected: 'PERMISSION_DENIED',
  },
];
