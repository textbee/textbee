'use client'

import { useState } from 'react'
import { useTheme } from 'next-themes'
import { Check, Copy } from 'lucide-react'
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter'
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash'
import go from 'react-syntax-highlighter/dist/esm/languages/prism/go'
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript'
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json'
import php from 'react-syntax-highlighter/dist/esm/languages/prism/php'
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python'
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

// Prism, registering only the languages the guide uses. The bare
// react-syntax-highlighter entry is the highlight.js build with every language
// compiled in, and it emits hljs-* class names that the Prism themes below do
// not style, so this both shrinks the chunk and makes the theme apply.
// The languages come from LANGUAGES in snippets.ts plus json for responses.
for (const [name, definition] of [
  ['bash', bash],
  ['go', go],
  ['javascript', javascript],
  ['json', json],
  ['php', php],
  ['python', python],
] as const) {
  SyntaxHighlighter.registerLanguage(name, definition)
}

// The previous guide hardcoded a dark slate background regardless of theme, so
// code blocks were the only dark thing on a light page.
export default function CodeBlock({
  code,
  language,
  className,
  wrap = false,
}: {
  code: string
  language: string
  className?: string
  // Wrap long lines instead of scrolling, for narrow places like dialogs
  wrap?: boolean
}) {
  const { resolvedTheme } = useTheme()
  const [copied, setCopied] = useState(false)
  const { toast } = useToast()

  // resolvedTheme is undefined on the server and on the first client render,
  // so both produce the light style and hydration matches. next-themes then
  // updates it, which is an ordinary post-hydration state change. Verified
  // against a console sweep, which catches hydration warnings.
  const isDark = resolvedTheme === 'dark'

  const copy = async () => {
    try {
      // Undefined on plain http, as on some self-hosted setups
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast({
        title: 'Could not copy the code',
        description: 'Select the code and copy it by hand.',
        variant: 'destructive',
      })
    }
  }

  return (
    <div className={cn('group relative', className)}>
      <Button
        type='button'
        variant='ghost'
        size='icon'
        onClick={copy}
        aria-label={copied ? 'Copied' : 'Copy code'}
        className='absolute right-2 top-2 z-10 h-7 w-7 bg-background/70 backdrop-blur hover:bg-background'
      >
        {copied ? (
          <Check className='h-3.5 w-3.5 text-success' />
        ) : (
          <Copy className='h-3.5 w-3.5' />
        )}
      </Button>

      <SyntaxHighlighter
        language={language}
        wrapLongLines={wrap}
        style={isDark ? oneDark : oneLight}
        customStyle={{
          margin: 0,
          borderRadius: '0.5rem',
          padding: '1rem',
          paddingRight: '2.75rem',
          fontSize: '0.8125rem',
          lineHeight: 1.6,
          // Long lines scroll inside the block rather than widening the page.
          overflowX: 'auto',
          // Wrapped lines may break inside long tokens, such as API keys
          overflowWrap: wrap ? 'anywhere' : undefined,
          maxWidth: '100%',
        }}
        codeTagProps={{ style: { fontFamily: 'var(--font-mono, ui-monospace, monospace)' } }}
      >
        {code}
      </SyntaxHighlighter>
    </div>
  )
}
