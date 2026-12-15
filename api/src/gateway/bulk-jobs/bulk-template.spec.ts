import {
  missingVariables,
  renderedLength,
  renderTemplate,
  requiredVariables,
  templateVariables,
  unknownVariables,
} from './bulk-template'

// Shared with web/.../bulk-send/bulk-csv.test.ts: keep both tables the same.
// [template, values, rendered, variables, variables without a default]
const DEFAULT_CASES: Array<
  [string, Record<string, string>, string, string[], string[]]
> = [
  ['Hi {{ name | there }},', {}, 'Hi there,', ['name'], []],
  ['Hi {{ name | there }},', { name: 'Ada' }, 'Hi Ada,', ['name'], []],
  ['Hi {{ name | there }},', { name: '' }, 'Hi there,', ['name'], []],
  ['Hi {{ name | there }},', { name: '  ' }, 'Hi there,', ['name'], []],
  ['Hi {{name|there}},', {}, 'Hi there,', ['name'], []],
  ['Hi {{ name | dear friend }}!', {}, 'Hi dear friend!', ['name'], []],
  ['Hi {{ name }},', { name: '  ' }, 'Hi   ,', ['name'], ['name']],
  ['{{ a | x | y }}', {}, 'x | y', ['a'], []],
  ['{{ a | }}', {}, '', ['a'], ['a']],
  ['{{ a | b } c }}', {}, '{{ a | b } c }}', [], []],
  ['{{ n | x }} and {{ n }}', {}, 'x and ', ['n'], ['n']],
  ['{{ a | b }}{{ c }}', { c: 'C' }, 'bC', ['a', 'c'], ['c']],
  ['{{ | x }}', {}, 'x', [], []],
  ['Hi {{ }}!', {}, 'Hi !', [], []],
  ['{{ | x }}{{ }}{{ a }}', {}, 'x', ['a'], ['a']],
  ['{{ constructor | x }}', {}, 'x', ['constructor'], []],
  ['Hi {{ name | "there" }},', {}, 'Hi there,', ['name'], []],
  ["Hi {{ name | 'there' }},", {}, 'Hi there,', ['name'], []],
  ['Hi {{ name | "there" }},', { name: ' ' }, 'Hi there,', ['name'], []],
  ['Dear{{ title | " sir " }}!', {}, 'Dear sir !', ['title'], []],
  ['{{ name | "" }}', {}, '', ['name'], ['name']],
  ["{{ name | '' }}", { name: 'Ada' }, 'Ada', ['name'], ['name']],
  ['{{ name | "there }}', {}, '"there', ['name'], []],
  ['{{ name | "there\' }}', {}, '"there\'', ['name'], []],
  ['{{ name | " }}', {}, '"', ['name'], []],
  ['{{ name | "a" b" }}', {}, 'a" b', ['name'], []],
]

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

  describe('default values', () => {
    it.each(DEFAULT_CASES)(
      'renders %j with %j',
      (template, values, rendered, variables, required) => {
        expect(renderTemplate(template, values)).toBe(rendered)
        expect(renderedLength(template, values)).toBe(rendered.length)
        expect(templateVariables(template)).toEqual(variables)
        expect(requiredVariables(template)).toEqual(required)
      },
    )

    it('uses the default for a null value', () => {
      expect(renderTemplate('Hi {{ a | x }}', { a: null as any })).toBe('Hi x')
    })

    it('never reports a variable with a default as unknown', () => {
      expect(unknownVariables('{{ name | there }} {{ order }}', [])).toEqual([
        'order',
      ])
    })

    it('stops filling at maxLength with a long default', () => {
      const template = `{{ a | ${'d'.repeat(100)} }}`.repeat(200)
      expect(renderedLength(template, {})).toBe(20_000)
      expect(renderTemplate(template, {}, 9000)).toHaveLength(9001)
    })

    it('lists required names with no value, or an empty or blank one', () => {
      expect(
        missingVariables(['a', 'b', 'c', 'd'], { a: 'x', b: '', c: ' ' }),
      ).toEqual(['b', 'c', 'd'])
      expect(missingVariables(['constructor'], {})).toEqual(['constructor'])
    })

    it('reads a long blank value once, however often it is used', () => {
      // 9,000 bytes of {{a|x}}: rows calls render this for every row, so a
      // blank 9,000-character value must cost about as much as a short one.
      // Checking it on every use made it over 10 times slower. A ratio, not
      // a time limit, so a busy machine does not fail it.
      const template = '{{a|x}}'.repeat(1285)
      const time = (vars: Record<string, string>) => {
        const started = performance.now()
        for (let i = 0; i < 20; i++) {
          renderedLength(template, vars)
          renderTemplate(template, vars, 9000)
          missingVariables(['a'], vars)
        }
        return performance.now() - started
      }
      time({ a: 'y' })
      const short = time({ a: 'y' })
      const blank = time({ a: ' '.repeat(9000) })
      expect(blank).toBeLessThan(short * 4 + 20)
      expect(renderTemplate(template, { a: ' '.repeat(9000) })).toBe(
        'x'.repeat(1285),
      )
    })

    it('scans 9,000 bytes of bars quickly', () => {
      const started = Date.now()
      const template = '{{ a |'.repeat(1500) + '}}'
      templateVariables(template)
      renderTemplate(template, {})
      expect(Date.now() - started).toBeLessThan(100)
    })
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
