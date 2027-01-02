// In-memory collections for the bulk job tests: the in-memory model plus the
// calls bulk jobs make (insertMany with unique keys, $addToSet, bulkWrite).
import { Types } from 'mongoose'
import { InMemoryModel, Row, matches } from './in-memory-model'

export class BulkFakeModel extends InMemoryModel {
  // Each entry is a set of fields that together must be unique
  constructor(private readonly uniqueTogether: string[][] = []) {
    super()
  }

  async insertMany(docs: Row[]) {
    const writeErrors: any[] = []
    docs.forEach((doc, index) => {
      const clash =
        this.uniqueTogether.some((fields) =>
          this.rows.some((row) =>
            fields.every((field) => String(row[field]) === String(doc[field])),
          ),
        ) ||
        this.rows.some((row) => doc._id && String(row._id) === String(doc._id))
      if (clash) {
        writeErrors.push({ code: 11000, index })
        return
      }
      this.rows.push({
        _id: new Types.ObjectId(),
        createdAt: new Date(),
        ...doc,
      })
    })
    if (writeErrors.length > 0) {
      throw Object.assign(new Error('E11000 duplicate key'), { writeErrors })
    }
    return docs
  }

  // Array operators on top of the base model: $addToSet, $push and $pull
  findOneAndUpdate(
    filter: Row,
    update: Row,
    options: Row = {},
  ): ReturnType<InMemoryModel['findOneAndUpdate']> {
    const { $addToSet, $push, $pull, ...rest } = update
    if (!$addToSet && !$push && !$pull) {
      return super.findOneAndUpdate(filter, update, options)
    }
    const row = this.rows.find((entry) => matches(entry, filter))
    if (row) {
      for (const [field, value] of Object.entries<any>($addToSet ?? {})) {
        const values = value?.$each ?? [value]
        row[field] = [...new Set([...(row[field] ?? []), ...values])]
      }
      for (const [field, value] of Object.entries<any>($push ?? {})) {
        row[field] = [...(row[field] ?? []), value]
      }
      for (const [field, value] of Object.entries<any>($pull ?? {})) {
        const out: unknown[] = value?.$in ?? [value]
        row[field] = (row[field] ?? []).filter(
          (entry: unknown) => !out.some((o) => String(o) === String(entry)),
        )
      }
    }
    // The base write sees the same filter; a missed row stays missed
    return super.findOneAndUpdate(
      row ? { _id: row._id } : filter,
      rest,
      options,
    )
  }

  async deleteMany(filter: Row) {
    const before = this.rows.length
    this.rows = this.rows.filter((row) => !matches(row, filter))
    return { deletedCount: before - this.rows.length }
  }

  async deleteOne(filter: Row) {
    const index = this.rows.findIndex((row) => matches(row, filter))
    if (index >= 0) this.rows.splice(index, 1)
    return { deletedCount: index >= 0 ? 1 : 0 }
  }

  async bulkWrite(ops: Row[]) {
    for (const op of ops) {
      if (op.updateOne)
        await this.updateOne(op.updateOne.filter, op.updateOne.update)
    }
    return {}
  }
}

export function bulkJobModels() {
  return {
    jobs: new BulkFakeModel(),
    rows: new BulkFakeModel([['job', 'contactNumber']]),
    batches: new BulkFakeModel(),
    devices: new BulkFakeModel(),
    sms: new BulkFakeModel(),
  }
}
