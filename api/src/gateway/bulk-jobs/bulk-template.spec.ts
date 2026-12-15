import {
  renderedLength,
  renderTemplate,
  templateVariables,
  unknownVariables,
} from './bulk-template'

describe('bulk template', () => {
  it('stops filling once the text passes maxLength', () => {
    const template = '{{a}}'.repeat(320)
    const value = 'x'.repeat(1_600_000)

    const out = renderTemplate(template, { a: value }, 9000)

    expect(out).toHaveLength(9001)
    expect(renderTemplate('Hi {{ a }}', { a: 'Bo' }, 5)).toBe('Hi Bo')
    expect(renderTemplate('Hi {{ a }}!', { a: 'Bo' }, 5)).toBe('Hi Bo!')
  })

  it('computes the rendered length without building the text', () => {
    expect(
      renderedLength('{{a}}'.repeat(320), { a: 'x'.repeat(1_600_000) }),
    ).toBe(512_000_000)
    expect(renderedLength('Hi {{ a }}, {{b}}!', { a: 'Bo' })).toBe(
      'Hi Bo, !'.length,
    )
  })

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

  describe('variable scan', () => {
    // The regex the scan replaced, kept here to check both agree
    const OLD = /\{\{\s*([^}]+?)\s*\}\}/g
    const oldRender = (t: string, vars: Record<string, string>) =>
      t.replace(OLD, (_, key: string) => vars[key.trim()] ?? '')

    it.each([
      'Hi {{ name }}!',
      '{{name}}{{ name }}',
      '{{}} {{ }} {{ name }',
      '{{{ name }}}',
      '{{ a } b }} {{ c }}',
      '{ {{x}} }} {{',
      'no variables',
    ])('renders %j as the old pattern did', (template) => {
      const vars = { name: 'Ada', c: 'C', x: 'X', '{ name': 'B', a: 'A' }
      expect(renderTemplate(template, vars)).toBe(oldRender(template, vars))
    })

    it.each([
      ['open braces', '{{'.repeat(4500)],
      ['spaces after braces', '{{' + ' '.repeat(8998)],
      ['spaces after four braces', '{{{{' + ' '.repeat(8996)],
      ['braces and spaces', '{{ '.repeat(3000)],
      ['single closing braces', '{{ a }'.repeat(1500)],
    ])('scans 9,000 bytes of %s quickly', (_, template) => {
      const started = Date.now()
      templateVariables(template)
      renderTemplate(template, {})
      expect(Date.now() - started).toBeLessThan(100)
    })
  })
})
