/**
 * @file migrations/roleRestructure.js
 * @description Pure planning for the role rename (ADMIN → MANAGER, INSPECTOR → INSPECTOR_STAFF) and
 * for undoing it. Nothing here touches a database; scripts/migrate-role-restructure.js does.
 *
 * Reports and backups hold ids, role names and counts only: no e-mail, phone, password or token.
 */

import { LEGACY_ROLE_MAP, Roles } from '../constants/appConstants.js';

export const FEATURE = 'role-restructure';
const LEGACY_ENTRIES = Object.entries(LEGACY_ROLE_MAP);
const LEGACY_NAMES = Object.keys(LEGACY_ROLE_MAP);
const NAMES_OLD_CODE_KNOWS = ['ADMIN', 'SALES_STAFF', 'INSPECTOR', 'CUSTOMER'];

const renamed = (name) => (Object.hasOwn(LEGACY_ROLE_MAP, name) ? LEGACY_ROLE_MAP[name] : name);
const heldNames = (user) => (user.roleNames?.length ? user.roleNames : [user.roleName].filter(Boolean));
const allNames = (user) => new Set([...(user.roleNames ?? []), user.roleName].filter(Boolean));
const holds = (user, name) => allNames(user).has(name);
const isUsable = (user, now) =>
  user.isActive !== false && !(user.lockedUntil && new Date(user.lockedUntil) > now);

/** Role fields of an account; a field that is absent in the document stays absent. */
const roleFieldsOf = (user) => ({
  ...(user.roleName === undefined ? {} : { roleName: user.roleName }),
  ...(user.roleNames === undefined ? {} : { roleNames: user.roleNames }),
});

const renameFields = (fields) => ({
  ...(fields.roleName === undefined ? {} : { roleName: renamed(fields.roleName) }),
  ...(fields.roleNames === undefined ? {} : { roleNames: fields.roleNames?.map(renamed) ?? null }),
});

export const sameRoleFields = (a, b) =>
  a.roleName === b.roleName && JSON.stringify(a.roleNames) === JSON.stringify(b.roleNames);

/** Old and new name both present: a person must decide which one is right. */
const findConflicts = (roles, users) => {
  const roleExists = new Set(roles.map((role) => role.name));
  return LEGACY_ENTRIES.filter(([legacy, current]) => (
    (roleExists.has(legacy) && roleExists.has(current)) ||
    users.some((user) => holds(user, legacy) && holds(user, current))
  )).map(([legacy, current]) => ({
    legacy,
    current,
    legacyAccounts: users.filter((user) => holds(user, legacy)).length,
    currentAccounts: users.filter((user) => holds(user, current)).length,
  }));
};

/**
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-016
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-018
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-020
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-021
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-022
 * @param {{ roles: object[], users: object[], now?: Date }} data
 */
export const planRoleMigration = ({ roles, users, now = new Date() }) => {
  const roleUpdates = roles
    .filter((role) => LEGACY_NAMES.includes(role.name))
    .map((role) => ({ _id: role._id, from: role.name, to: renamed(role.name) }));
  const userUpdates = users
    .filter((user) => LEGACY_NAMES.some((name) => holds(user, name)))
    .map((user) => {
      const before = roleFieldsOf(user);
      return { _id: user._id, before, after: renameFields(before) };
    });

  const usable = users.filter((user) => isUsable(user, now));
  const managersBefore = usable.filter((user) => holds(user, 'ADMIN') || holds(user, Roles.MANAGER)).length;
  const managersAfter = usable.filter((user) => heldNames(user).map(renamed).includes(Roles.MANAGER)).length;

  const conflicts = findConflicts(roles, users);
  const hasChanges = roleUpdates.length > 0 || userUpdates.length > 0;
  const blockers = conflicts.map((item) =>
    `${item.legacy} (${item.legacyAccounts} account(s)) and ${item.current} (${item.currentAccounts} account(s)) both exist.`);
  if (hasChanges && managersAfter === 0) blockers.push('No usable MANAGER would remain after the change.');

  return {
    roleUpdates, userUpdates, conflicts, blockers, hasChanges,
    totals: { roles: roles.length, users: users.length, managersBefore, managersAfter },
  };
};

/** What is needed to undo the migration. Written before the first change (REQ-017). */
export const buildBackup = ({ plan, dbName, now = new Date() }) => ({
  feature: FEATURE,
  database: dbName,
  createdAt: now.toISOString(),
  roles: plan.roleUpdates.map(({ _id, from, to }) => ({ _id: String(_id), from, to })),
  users: plan.userUpdates.map(({ _id, before, after }) => ({ _id: String(_id), before, after })),
});

/** @returns {string[]} Reasons this file cannot be used against `dbName` (empty = usable). */
export const backupErrors = (backup, dbName) => {
  if (backup?.feature !== FEATURE || !Array.isArray(backup.roles) || !Array.isArray(backup.users)) {
    return ['The backup file was not written by this migration.'];
  }
  return backup.database === dbName ? [] : [`The backup file belongs to database "${backup.database}".`];
};

/**
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-024
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-025
 * @param {{ backup: object, roles: object[], users: object[] }} data
 */
export const planRollback = ({ backup, roles, users }) => {
  const rolesById = new Map(roles.map((role) => [String(role._id), role]));
  const usersById = new Map(users.map((user) => [String(user._id), user]));

  const roleUpdates = backup.roles.filter((role) => rolesById.get(role._id)?.name === role.to);
  const blockers = roleUpdates
    .filter(({ _id, from }) => roles.some((role) => role.name === from && String(role._id) !== _id))
    .map(({ from }) => `Another ${from} role already exists.`);

  const userUpdates = [];
  const skipped = [];
  backup.users.forEach((entry) => {
    const user = usersById.get(entry._id);
    const current = user ? roleFieldsOf(user) : null;
    if (current && sameRoleFields(current, entry.after)) userUpdates.push(entry);
    else if (!current || !sameRoleFields(current, entry.before)) skipped.push(entry._id);
  });

  const reverted = new Set(userUpdates.map((entry) => entry._id));
  const unusableByOldCode = users
    .filter((user) => !reverted.has(String(user._id)))
    .filter((user) => [...allNames(user)].some((name) => !NAMES_OLD_CODE_KNOWS.includes(name)))
    .map((user) => String(user._id));

  return { roleUpdates, userUpdates, skipped, unusableByOldCode, blockers };
};

const countBy = (updates) => LEGACY_ENTRIES.map(([legacy, current]) =>
  `  ${legacy} → ${current}: ${updates.filter(({ before }) => holds(before, legacy)).length} account(s)`);

/** @returns {string[]} Lines to print. */
export const formatPlan = (plan) => [
  `Roles to rename: ${plan.roleUpdates.length} of ${plan.totals.roles}`,
  `Accounts to update: ${plan.userUpdates.length} of ${plan.totals.users}`,
  ...countBy(plan.userUpdates),
  `Usable administrators: ${plan.totals.managersBefore} now, ${plan.totals.managersAfter} MANAGER after`,
  ...plan.blockers.map((line) => `BLOCKING ${line}`),
];

/** @returns {string[]} Lines to print. */
export const formatRollback = (plan) => [
  `Roles to restore: ${plan.roleUpdates.length}`,
  `Accounts to restore: ${plan.userUpdates.length}`,
  `Accounts skipped (roles changed since the migration): ${plan.skipped.join(', ') || 'none'}`,
  `Accounts the old code cannot use: ${plan.unusableByOldCode.join(', ') || 'none'}`,
  ...plan.blockers.map((line) => `BLOCKING ${line}`),
];
