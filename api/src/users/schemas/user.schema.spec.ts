import { createConnection, Schema } from 'mongoose'
import { UserSchema } from './user.schema'

describe('User schema', () => {
  it('never selects the password hash by default', () => {
    expect(UserSchema.path('password').options.select).toBe(false)
  })

  it.each(['email', 'name', 'role', 'emailVerifiedAt'])(
    'still returns %s by default',
    (field) => {
      expect(UserSchema.path(field).options.select).toBeUndefined()
    }
  )

  it.each(['emailVerificationWaivedAt', 'emailVerificationWaivedReason'])(
    'never selects %s by default',
    (field) => {
      expect(UserSchema.path(field).options.select).toBe(false)
    }
  )

  it('keeps the waiver out of JSON, also inside another document', () => {
    const connection = createConnection()
    const Users = connection.model('User', UserSchema)
    const Owned = connection.model(
      'Owned',
      new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User' } }),
    )
    const user = new Users({
      email: 'sam@example.com',
      emailVerificationWaivedAt: new Date(),
      emailVerificationWaivedReason: 'private note',
    })

    for (const value of [user, new Owned({ user })]) {
      const sent = JSON.stringify(value)
      expect(sent).toContain('sam@example.com')
      expect(sent).not.toContain('emailVerificationWaived')
    }
  })
})
