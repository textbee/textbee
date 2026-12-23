// An in-memory collection whose documents keep nested objects, for code that
// filters and updates dotted paths and also reads the nested value.
import { Types } from 'mongoose'
import { Row, matches } from './in-memory-model'

function flatten(value: Row, prefix = '', out: Row = {}): Row {
  for (const [key, entry] of Object.entries(value)) {
    const path = prefix + key
    out[path] = entry
    if (entry && Object.getPrototypeOf(entry) === Object.prototype)
      flatten(entry, `${path}.`, out)
  }
  return out
}

function write(row: Row, path: string, value: unknown) {
  const keys = path.split('.')
  const last = keys.pop()!
  let target = row
  for (const key of keys) {
    if (!target[key] && value === undefined) return
    target = target[key] ??= {}
  }
  if (value === undefined) delete target[last]
  else target[last] = value
}

// Reads $literal and skips the other expressions of a pipeline
function apply(row: Row, update: Row | Row[]) {
  if (Array.isArray(update)) {
    for (const stage of update) {
      for (const [path, value] of Object.entries<any>(stage.$set ?? {})) {
        if (value && typeof value === 'object' && '$literal' in value)
          write(row, path, value.$literal)
      }
      for (const path of [stage.$unset ?? []].flat())
        write(row, path, undefined)
    }
    return
  }
  const touched = [
    ...Object.keys(update.$set ?? {}),
    ...Object.keys(update.$unset ?? {}),
  ]
  if (new Set(touched).size !== touched.length)
    throw new Error('conflicting update paths')
  for (const [path, value] of Object.entries(update.$set ?? {}))
    write(row, path, value)
  for (const path of Object.keys(update.$unset ?? {}))
    write(row, path, undefined)
  for (const [path, by] of Object.entries<any>(update.$inc ?? {})) {
    write(row, path, (flatten(row)[path] ?? 0) + by)
  }
}

function query(run: () => any): any {
  let result: Promise<any> | undefined
  const once = () => (result ??= Promise.resolve().then(run))
  const self: any = {
    then: (ok: any, ko: any) => once().then(ok, ko),
    catch: (ko: any) => once().catch(ko),
    exec: once,
  }
  for (const name of ['lean', 'select', 'populate', 'limit', 'sort'])
    self[name] = () => self
  return self
}

const copy = (row: Row | undefined) =>
  row
    ? {
        ...row,
        ...(row.metadata && { metadata: { ...row.metadata } }),
        depopulate: () => undefined,
      }
    : null

export class NestedModel {
  rows: Row[] = []

  seed(row: Row): Row {
    this.rows.push({ _id: new Types.ObjectId(), createdAt: new Date(), ...row })
    return this.rows[this.rows.length - 1]
  }

  private all = (filter: Row) =>
    this.rows.filter((row) => matches(flatten(row), filter))

  create = async (row: Row) => copy(this.seed(row))
  insertMany = async (rows: Row[]) => rows.map((row) => copy(this.seed(row)))
  findOne = (filter: Row) => query(() => copy(this.all(filter)[0]))
  findById = (id: unknown) => this.findOne({ _id: id })
  find = (filter: Row) => query(() => this.all(filter).map(copy))
  exists = async (filter: Row) => copy(this.all(filter)[0])
  countDocuments = async (filter: Row) => this.all(filter).length
  distinct = async (field: string, filter: Row) => [
    ...new Set(this.all(filter).map((row) => row[field])),
  ]
  findOneAndUpdate = (filter: Row, update: Row, options: Row = {}) =>
    query(() => {
      const row = this.all(filter)[0]
      const before = copy(row)
      if (row) apply(row, update)
      return options.returnDocument === 'after' ? copy(row) : before
    })
  findByIdAndUpdate = (id: unknown, update: Row, options: Row = {}) =>
    this.findOneAndUpdate({ _id: id }, update, options)
  private update = (rows: Row[], update: Row) => {
    for (const row of rows) apply(row, update)
    return { matchedCount: rows.length, modifiedCount: rows.length }
  }
  updateOne = (filter: Row, update: Row) =>
    query(() => this.update(this.all(filter).slice(0, 1), update))
  updateMany = (filter: Row, update: Row) =>
    query(() => this.update(this.all(filter), update))
  bulkWrite = async (writes: Row[]) => {
    for (const { updateOne } of writes)
      this.update(this.all(updateOne.filter).slice(0, 1), updateOne.update)
  }
}
