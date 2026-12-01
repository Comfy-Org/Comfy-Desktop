import { can } from '../../milestones'

export function futureOnly<T extends string>(chosen: { id: T }, fixed: T): { id: T } {
  return {
    get id(): T {
      return can.value.futureVision ? chosen.id : fixed
    },
    set id(value: T) {
      chosen.id = value
    }
  }
}
