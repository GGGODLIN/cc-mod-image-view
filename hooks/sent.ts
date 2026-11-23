// `ids` are the paste numbers Claude Code stores with the prompt (imagePasteIds), one per image
// block in order, so `[Image #ids[i]]` is block i. A prompt with no images has both empty.
export type SentMessage = { uuid: string; text: string; ids: number[]; kinds: string[] }

type Block = { type?: unknown; text?: unknown; source?: { media_type?: unknown; data?: unknown } }
type Row = { uuid: string; blocks: Block[]; pasteIds: unknown }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function contentOf(line: string): Row | null {
  if (typeof line !== 'string' || line.trim() === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (parsed.type !== 'user' || parsed.isMeta === true || typeof parsed.uuid !== 'string' || parsed.uuid.length === 0) return null
  const message = isRecord(parsed.message) ? parsed.message : null
  const content = message?.content
  const blocks: Block[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
  if (blocks.length === 0 || blocks.some(block => isRecord(block) && block.type === 'tool_result')) return null
  return { uuid: parsed.uuid, blocks, pasteIds: parsed.imagePasteIds }
}

const textOf = (blocks: Block[]) =>
  blocks
    .filter(block => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('\n')

export function sentMessages(lines: string): SentMessage[] {
  if (typeof lines !== 'string' || lines.length === 0) return []
  const out: SentMessage[] = []
  for (const line of lines.split(/\r?\n/u)) {
    const row = contentOf(line)
    if (row === null) continue
    const kinds = row.blocks
      .filter(block => isRecord(block) && block.type === 'image')
      .map(block => {
        const source = isRecord(block.source) ? block.source : null
        return typeof source?.media_type === 'string' ? source.media_type : ''
      })
    const ids =
      Array.isArray(row.pasteIds) && row.pasteIds.every(id => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
        ? (row.pasteIds as number[])
        : []
    const paired = ids.length === kinds.length && kinds.length > 0
    out.push({ uuid: row.uuid, text: textOf(row.blocks), ids: paired ? ids : [], kinds: paired ? kinds : [] })
  }
  return out
}

export function messageFor(messages: readonly SentMessage[], text: string): SentMessage | undefined {
  if (typeof text !== 'string') return undefined
  const wanted = text.trim()
  if (wanted === '') return undefined
  const same = messages.filter(message => message.text.trim() === wanted)
  const first = same[0]
  if (first === undefined || same.some(message => message.ids.join(',') !== first.ids.join(','))) return undefined
  return first.ids.length > 0 ? first : undefined
}

export function imageBlock(line: string, index: number): { mediaType: string; base64: string } | null {
  if (!Number.isInteger(index) || index < 0) return null
  const row = contentOf(line)
  const images = row?.blocks.filter(block => isRecord(block) && block.type === 'image')
  if (images === undefined || index >= images.length) return null
  const candidate = images[index]
  const source = candidate !== undefined && isRecord(candidate.source) ? candidate.source : null
  if (typeof source?.data !== 'string' || source.data.trim() === '') return null
  return { mediaType: typeof source.media_type === 'string' ? source.media_type : '', base64: source.data }
}
