/**
 * @file helpers/auth/effectivePermissions.js
 * @description Works out which roles an account holds and what they allow, for the auth middleware.
 *
 * Only names listed in ROLE_PERMISSIONS count. A role left over from an older version of the code
 * (for example ADMIN recreated in the shared database by a backend that was not updated) grants
 * nothing, even when its Role document still lists permissions.
 */

import { ROLE_PERMISSIONS } from '../../constants/appConstants.js';

const isKnownRole = (name) => Object.hasOwn(ROLE_PERMISSIONS, name);

/** Every role name stored on the account, tolerating documents from before KAN-93. */
export const roleNamesOf = (user) =>
  (user?.roleNames?.length ? user.roleNames : (user?.roleName ? [user.roleName] : []));

/**
 * Union of the permissions of every known role the account holds (KAN-93).
 * Uses the populated Role documents; falls back to the static matrix when `roles` holds bare
 * ObjectIds (role document deleted, or a driver that did not populate).
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-005
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-006
 * @param {object} user  Account with `roles` populated.
 * @returns {string[]}
 */
export const effectivePermissionsOf = (user) => {
  const names = roleNamesOf(user).filter(isKnownRole);
  const documents = (user?.roles ?? []).filter(
    (role) => role && Array.isArray(role.permissions) && names.includes(role.name)
  );
  const granted = documents.length
    ? documents.flatMap((role) => role.permissions)
    : names.flatMap((name) => ROLE_PERMISSIONS[name]);
  return [...new Set(granted)];
};
