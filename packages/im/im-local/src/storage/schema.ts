export const PARTICIPANT = 'im.persistence'
export const PROTOCOL = 'im-persistence/1'
export const HANDLER = 'im.register'
export const MIGRATION = { owner: PARTICIPANT, id: 'im-1' }
export const TABLES = ['im_exchange', 'im_key', 'im_message', 'im_sending', 'im_account', 'im_owed']
export const ROW_LIMIT = 5_000
