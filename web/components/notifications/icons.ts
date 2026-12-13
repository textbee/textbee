import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  BookOpen,
  CreditCard,
  Download,
  Mail,
  MessageSquare,
  ShieldAlert,
  Smartphone,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'

// The names the server accepts. An unknown name shows no icon.
const ICONS = new Map<string, LucideIcon>([
  ['alert-triangle', AlertTriangle],
  ['arrow-up-right', ArrowUpRight],
  ['bell-ring', BellRing],
  ['book-open', BookOpen],
  ['credit-card', CreditCard],
  ['download', Download],
  ['mail', Mail],
  ['message-square', MessageSquare],
  ['shield-alert', ShieldAlert],
  ['smartphone', Smartphone],
  ['sparkles', Sparkles],
])

export const noticeIcon = (name: string | undefined): LucideIcon | undefined =>
  name ? ICONS.get(name) : undefined
