import type { DeclarationRefusal } from './permission-declarations.ts'

const placesOf = ({ room }: DeclarationRefusal, none: string, and: string) =>
  room === undefined || room.by.length === 0 ? none : room.by.join(and)

/** Why a capability has no call permission in force, for a model that used or made it. */
export function refusalForModel(refusal: DeclarationRefusal): string {
  const taken = String(refusal.room?.taken ?? 0)
  const again = `When a person disables or removes one (${placesOf(refusal, 'of any gated category', ', ')}), this one is registered by itself`
  switch (refusal.reason) {
    case 'lease-budget':
      return `the tenant has call permissions for ${taken} capabilities already, and that is the most. ${again}`
    case 'item-budget':
      return `the ${taken} capabilities with call permissions leave no room for what this one declares. ${again}`
    case 'registration':
      return 'its registration was refused'
    case 'unadopted':
      return 'the call permissions of the tenant could not be brought into force several times in a row. It is tried again by itself, and works as soon as that succeeds'
  }
}

/** The same, for the person who looks at the asset. */
export function refusalForPerson(refusal: DeclarationRefusal): string {
  const taken = String(refusal.room?.taken ?? 0)
  const again = `停用或移除一份（${placesOf(refusal, '带调用权限的任意一类', '、')}）腾出位置，它会自己登记上，不用再动它。`
  switch (refusal.reason) {
    case 'lease-budget':
      return `调用权限没登记上，现在不能用：带调用权限的已有 ${taken} 份，到上限了。${again}`
    case 'item-budget':
      return `调用权限没登记上，现在不能用：已有的 ${taken} 份把能登记的权限项占满了。${again}`
    case 'registration':
      return '调用权限没登记上，现在不能用：登记被拒。'
    case 'unadopted':
      return '调用权限登记了却一直没能生效，现在不能用。正在自动重试，成了就立刻能用。'
  }
}
