import {
  renderTemplate,
  templateVariables,
  unknownVariables,
} from './bulk-template'

describe('bulk template', () => {
  it('fills variables with or without spaces inside the braces', () => {
    expect(
      renderTemplate('Hi {{ name }}, order {{order_id}}.', {
        name: 'Ada',
        order_id: 'A-1',
      }),
    ).toBe('Hi Ada, order A-1.')
  })

  it('turns an unknown or empty variable into empty text', () => {
    expect(renderTemplate('Hi {{ name }}{{ missing }}!', { name: '' })).toBe(
      'Hi !',
    )
    expect(renderTemplate('Hi {{ name }}', null)).toBe('Hi ')
  })

  it('lists each variable once, in order of first use', () => {
    expect(templateVariables('{{ b }} {{a}} {{ b }}')).toEqual(['b', 'a'])
  })

  it('reports the variables no row provides', () => {
    expect(unknownVariables('{{ name }} {{ nickname }}', ['name'])).toEqual([
      'nickname',
    ])
    expect(unknownVariables('plain text', [])).toEqual([])
  })
})
