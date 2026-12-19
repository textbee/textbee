// An in-memory collection for unit tests. It knows the filter and update
// operators the sign-in code uses. Each call runs to its end before it
// returns, like one database write, so parallel calls interleave only at
// their awaits.
import { Types } from 'mongoose'

export type Row = Record<string, any>

export const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date || b instanceof Date
    ? new Date(a as any).getTime() === new Date(b as any).getTime()
    : String(a) === String(b)

export function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return (condition as Row[]).some((part) => matches(row, part))
    if (key === '$and') return (condition as Row[]).every((part) => matches(row, part))
    if (key === '$nor') return !(condition as Row[]).some((part) => matches(row, part))
    const value = row[key]
    const isOperator =
      condition &&
      typeof condition === 'object' &&
      !(condition instanceof Date) &&
      !(condition instanceof Types.ObjectId) &&
      Object.keys(condition).some((name) => name.startsWith('$'))
    if (!isOperator) {
      if (condition === null) return value === null || value === undefined
      return value !== undefined && sameValue(value, condition)
    }
    return Object.entries(condition).every(([op, arg]: [string, any]) => {
      switch (op) {
        case '$exists':
          return arg ? value !== undefined : value === undefined
        case '$ne':
          return value === undefined || !sameValue(value, arg)
        case '$in':
          return (arg as unknown[]).some((entry) => sameValue(value, entry))
        case '$nin':
          return !(arg as unknown[]).some((entry) => sameValue(value, entry))
        case '$gt':
          return value !== undefined && value !== null && value > arg
        case '$gte':
          return value !== undefined && value !== null && value >= arg
        case '$lt':
          return value !== undefined && value !== null && value < arg
        case '$lte':
          return value !== undefined && value !== null && value <= arg
        case '$regex':
          return (
            typeof value === 'string' &&
            new RegExp(arg, (condition as Row).$options ?? '').test(value)
          )
        case '$options':
          return true
        default:
          throw new Error(`operator ${op} not supported`)
      }
    })
  })
}

function applyUpdate(row: Row, update: Row, inserting: boolean) {
  const ops = Object.keys(update).some((key) => key.startsWith('$')) ? update : { $set: update }
  for (const [key, value] of Object.entries(ops.$set ?? {})) row[key] = value
  for (const [key, value] of Object.entries(ops.$inc ?? {})) row[key] = (row[key] ?? 0) + value
  for (const key of Object.keys(ops.$unset ?? {})) delete row[key]
  if (inserting) for (const [key, value] of Object.entries(ops.$setOnInsert ?? {})) row[key] = value
  row.updatedAt = new Date()
}

class Query<T> implements PromiseLike<T> {
  constructor(private readonly run: () => T) {}
  lean() {
    return Promise.resolve(this.run())
  }
  exec() {
    return Promise.resolve(this.run())
  }
  then<A, B>(ok?: (value: T) => A | PromiseLike<A>, ko?: (reason: any) => B | PromiseLike<B>) {
    return Promise.resolve(this.run()).then(ok, ko)
  }
  catch<B>(ko?: (reason: any) => B | PromiseLike<B>) {
    return this.then(undefined, ko)
  }
}

export class InMemoryModel {
  rows: Row[] = []
  constructor(private readonly unique: string[] = []) {}

  private copy = (row: Row | undefined) => (row ? { ...row } : null)

  seed(...rows: Row[]) {
    for (const row of rows) {
      this.rows.push({ _id: new Types.ObjectId(), createdAt: new Date(), ...row })
    }
    return this.rows[this.rows.length - 1]
  }

  async create(doc: Row) {
    for (const field of this.unique) {
      if (this.rows.some((row) => doc[field] !== undefined && row[field] === doc[field])) {
        throw Object.assign(new Error(`E11000 duplicate key ${field}_1`), {
          code: 11000,
          keyPattern: { [field]: 1 },
        })
      }
    }
    const row = { _id: new Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...doc }
    this.rows.push(row)
    return { ...row }
  }

  findOne(filter: Row) {
    return new Query(() => this.copy(this.rows.find((row) => matches(row, filter))))
  }

  findById(id: unknown) {
    return this.findOne({ _id: id })
  }

  find(
    filter: Row,
    _projection?: unknown,
    options: {
      limit?: number
      skip?: number
      sort?: Record<string, 1 | -1>
      collation?: { strength?: number }
    } = {},
  ) {
    return new Query(() => {
      const found = this.rows.filter((row) => matches(row, filter)).map((row) => ({ ...row }))
      // Sort fields in order. ObjectIds and dates compare by their string and
      // time; a missing value sorts lowest, as in MongoDB. Collation strength
      // 1 or 2 compares text without case.
      const caseless = (options.collation?.strength ?? 3) <= 2
      const compare = (a: unknown, b: unknown): number => {
        if (a == null || b == null) return a == null ? (b == null ? 0 : -1) : 1
        if (a instanceof Date || b instanceof Date) {
          return new Date(a as any).getTime() - new Date(b as any).getTime()
        }
        if (caseless && typeof a === 'string' && typeof b === 'string') {
          return a.localeCompare(b, 'en', { sensitivity: 'accent' })
        }
        const [x, y] = [String(a), String(b)]
        return x < y ? -1 : x > y ? 1 : 0
      }
      const keys = Object.entries(options.sort ?? {})
      if (keys.length) {
        found.sort((a, b) => {
          for (const [field, order] of keys) {
            const result = compare(a[field], b[field])
            if (result) return result * order
          }
          return 0
        })
      }
      const from = options.skip ?? 0
      return options.limit ? found.slice(from, from + options.limit) : found.slice(from)
    })
  }

  findOneAndUpdate(filter: Row, update: Row, options: Row = {}) {
    return new Query(() => {
      const row = this.rows.find((entry) => matches(entry, filter))
      if (!row) return null
      const before = { ...row }
      applyUpdate(row, update, false)
      return options.returnDocument === 'after' ? { ...row } : before
    })
  }

  updateOne(filter: Row, update: Row, options: Row = {}) {
    return new Query(() => {
      const row = this.rows.find((entry) => matches(entry, filter))
      if (row) {
        applyUpdate(row, update, false)
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 }
      }
      if (options.upsert) {
        const created: Row = { createdAt: new Date() }
        for (const [key, value] of Object.entries(filter)) {
          if (!key.startsWith('$')) created[key] = value
        }
        applyUpdate(created, update, true)
        this.rows.push(created)
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
      }
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 }
    })
  }

  findByIdAndUpdate(id: unknown, update: Row, options: Row = {}) {
    return this.findOneAndUpdate({ _id: id }, update, options)
  }

  updateMany(filter: Row, update: Row) {
    return new Query(() => {
      const rows = this.rows.filter((entry) => matches(entry, filter))
      for (const row of rows) applyUpdate(row, update, false)
      return { matchedCount: rows.length, modifiedCount: rows.length }
    })
  }

  async deleteOne(filter: Row) {
    const index = this.rows.findIndex((row) => matches(row, filter))
    if (index >= 0) this.rows.splice(index, 1)
    return { deletedCount: index >= 0 ? 1 : 0 }
  }

  async countDocuments(filter: Row) {
    return this.rows.filter((row) => matches(row, filter)).length
  }

  async distinct(field: string, filter: Row) {
    return [...new Set(this.rows.filter((row) => matches(row, filter)).map((row) => row[field]))]
  }

  async exists(filter: Row) {
    const row = this.rows.find((entry) => matches(entry, filter))
    return row ? { _id: row._id } : null
  }
}
