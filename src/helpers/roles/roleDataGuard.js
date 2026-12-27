/**
 * @file helpers/roles/roleDataGuard.js
 * @description Checks, before anything is seeded, that the role names stored in the database match
 * this version of the code.
 *
 * Why it must run first: on data that still says ADMIN, the seeders would find no MANAGER and
 * create one with the default password, while the real administrators lose access.
 *
 * Read-only: it counts documents and never changes them.
 */

import Role from '../../models/Role.js';
import User from '../../app/users/model.js';
import { LEGACY_ROLE_MAP, Roles } from '../../constants/appConstants.js';

export const MIGRATION_COMMAND = 'npm run migrate:roles';

const LEGACY_NAMES = Object.keys(LEGACY_ROLE_MAP);
const holding = (names) => ({ $or: [{ roleNames: { $in: names } }, { roleName: { $in: names } }] });

/**
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-014
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-015
 * @param {{ adminAccounts: number, managerAccounts: number, legacyAccounts: number, legacyRoles: number }} counts
 * @returns {'migration-required'|'legacy-leftovers'|'ready'}
 */
export const roleDataStateOf = ({ adminAccounts, managerAccounts, legacyAccounts, legacyRoles }) => {
  if (adminAccounts > 0 && managerAccounts === 0) return 'migration-required';
  if (legacyAccounts > 0 || legacyRoles > 0) return 'legacy-leftovers';
  return 'ready';
};

const countRoleData = async () => {
  const [adminAccounts, managerAccounts, legacyAccounts, legacyRoles] = await Promise.all([
    User.countDocuments(holding(['ADMIN'])),
    User.countDocuments(holding([Roles.MANAGER])),
    User.countDocuments(holding(LEGACY_NAMES)),
    Role.countDocuments({ name: { $in: LEGACY_NAMES } }),
  ]);
  return { adminAccounts, managerAccounts, legacyAccounts, legacyRoles };
};

/**
 * Throws when the data must be migrated first; warns when only leftovers of the old names remain.
 * Call it before `Role.seedDefaultRoles()` and `seedAdminAccount()`.
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-014
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-015
 * @returns {Promise<string>} The state found.
 */
export const assertRoleDataReady = async () => {
  const counts = await countRoleData();
  const state = roleDataStateOf(counts);

  if (state === 'migration-required') {
    throw new Error(
      `The database still uses the old role names (${counts.adminAccounts} ADMIN account(s), no MANAGER). ` +
      `Nothing was written. Run "${MIGRATION_COMMAND}" (dry run) and migrate the data before starting this version.`
    );
  }
  if (state === 'legacy-leftovers') {
    console.warn(
      `⚠️  Old role names remain in the database: ${counts.legacyAccounts} account(s), ${counts.legacyRoles} role(s). ` +
      'They grant no access here. A backend running older code may have created them.'
    );
  }
  return state;
};
