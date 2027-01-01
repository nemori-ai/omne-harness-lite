import { heldPoint, type KeyBinding } from '@omne-harness/assets'

export const IM_ACCOUNT_CATEGORY = 'im-account'
export const IM_ACCOUNTS_POINT = 'im.accounts'
/** Under another platform, or held anew, a key a person filled in is not there. */
export const IM_ACCOUNT_KEYS: KeyBinding = Object.freeze({
  tag: 'im-account',
  to: Object.freeze([Object.freeze({ item: 'platform' })]),
})
export const imAccountsPoint = heldPoint({
  name: IM_ACCOUNTS_POINT,
  key: 'the name of the account',
  summary:
    'The IM accounts each tenant holds: which platform, and what the person fills in for it.',
})
