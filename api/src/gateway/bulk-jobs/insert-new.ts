import { Model } from 'mongoose'

/**
 * Inserts documents that carry their own _id, in any order. A document
 * refused as a duplicate key is skipped; any other error is thrown.
 * Returns the ids of the skipped documents.
 */
export async function insertSkippingDuplicates(
  model: Model<any>,
  documents: Array<Record<string, any>>,
): Promise<Set<string>> {
  const skipped = new Set<string>()
  if (documents.length === 0) return skipped
  try {
    await model.insertMany(documents, {
      ordered: false,
      throwOnValidationError: true,
    })
  } catch (error) {
    const writeErrors: any[] = error?.writeErrors ?? []
    if (writeErrors.length === 0) throw error
    for (const writeError of writeErrors) {
      const code = writeError?.code ?? writeError?.err?.code
      if (code !== 11000) throw error
      const index = writeError?.index ?? writeError?.err?.index
      if (documents[index]) skipped.add(String(documents[index]._id))
    }
  }
  return skipped
}
