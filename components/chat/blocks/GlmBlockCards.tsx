/**
 * GlmBlockCards — renderers for the LEGACY `<glm_block>` HTML tokens that
 * ride inside a text block's / message.content's markdown (bundle marked
 * extension i_e; dispatcher lO @1294568). NOT content_blocks — models that
 * predate structured blocks serialize inline tool executions this way:
 *
 *   {"type":"tool_call",  "data":{name, arguments, loading?}}
 *     → search/msearch/open/click cards (web C4e)
 *   {"type":"tool_result","data":{name, result:[…]}}
 *     → "Search Result Count: N" row (web oO)
 *   {"type":"mcp",        "data":{metadata{…}, browser?, ppt?}}
 *     → the SAME generic card the web's RW renders
 *
 * HeroUI method: ToolCallCard Surface rows + soft stat chips, muted meta.
 *
 * [STREAM-TAIL] (desktop round-44 6fe70d6): blocks that mount while their
 * message is LIVE-STREAMING fade in with the desktop stream-tail spec
 * (280ms ease-out, opacity 0.45→1 + 1.5px Y-settle — `.zai-stream-tail`).
 * Desktop scopes the class to `streaming && isLast` (MarkdownRenderer
 * :1125-1132); the RN equivalent is the mount gate here — TextSegments
 * passes `streaming={isStreaming && isLastSegment}`, and Reanimated
 * entering runs once at MOUNT, so a card animates ONLY when it mounts as
 * the live tail (a NEW block appearing mid-stream). Hydrated history rows
 * carry isStreaming=false → generic mount fade; a mid-stream ATTACH (chat
 * opened on a live row) fades only the row's LAST segment, exactly like
 * the desktop class scope — not every block of the row.
 */
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Chip, useThemeColor } from 'heroui-native';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import type { LegacySegment } from '@/lib/blocks';
import { getToolMeta, safeJsonParse } from '@/lib/blocks';
import { ToolCallCard, STREAM_TAIL_ENTERING } from './ToolCallCard';

export interface GlmSegmentProps {
  segment: LegacySegment;
  /** Streaming — legacy cards animate their loading dot until done. */
  messageDone: boolean;
  /** [STREAM-TAIL] this segment is the LIVE TAIL — the bubble's per-row
   * isStreaming AND this is the message's last segment (desktop's
   * `streaming && isLast`, MarkdownRenderer :1125-1132). A segment that
   * mounts under this flag fades in with the desktop stream-tail spec;
   * hydrated history and non-tail segments pass false. */
  streaming?: boolean;
}

/** glm_block tool_call — only search/msearch/open/click are carded on the
 *  web (C4e); loading spins while data.loading && !messageDone. */
export const GlmToolCallCard = memo(function GlmToolCallCard({
  segment,
  messageDone,
  streaming = false,
}: GlmSegmentProps) {
  if (segment.kind !== 'tool_call') return null;
  const name = segment.name;
  const args = segment.args;
  const loading = segment.loading && !messageDone;

  if (name === 'search' || name === 'msearch' || name === 'open' || name === 'click' || name === 'visit_page') {
    const url = typeof args.url === 'string' ? args.url : '';
    return (
      <ToolCallCard
        name={name}
        args={args}
        loading={loading}
        url={url || undefined}
        className="my-2"
        streamTail={streaming}
      />
    );
  }
  return <ToolCallCard name={name} args={args} loading={loading} className="my-2" streamTail={streaming} />;
});
GlmToolCallCard.displayName = 'GlmToolCallCard';

/** glm_block tool_result — the web shows a count row + View button opening
 *  the search panel; we render the count + favicon-less result chips (v1:
 *  count only — the sources rail already lists citations). */
export const GlmToolResultCard = memo(function GlmToolResultCard({
  segment,
  streaming = false,
}: GlmSegmentProps) {
  const [muted, foreground] = useThemeColor(['muted', 'foreground']);
  if (segment.kind !== 'tool_result') return null;
  const results = Array.isArray(segment.result) ? segment.result : [];
  const ResultGlyph = getToolMeta(segment.name).icon;
  // entering is consumed at MOUNT only — the streaming gate below is read
  // once per mount (history mounts land on the plain FadeIn).
  const entering = streaming ? STREAM_TAIL_ENTERING : FadeIn.duration(200);
  return (
    <Reanimated.View entering={entering} exiting={FadeOut.duration(150)}>
      <View style={[styles.resultRow, styles.resultRowGap]}>
        <ResultGlyph size={15} color={muted} />
        <Text style={[styles.resultText, { color: foreground }]}>
          Search Result Count: {results.length}
        </Text>
        {results.length > 0 && (
          <Chip size="sm" variant="tertiary" color="default">
            {results.length} results
          </Chip>
        )}
      </View>
    </Reanimated.View>
  );
});
GlmToolResultCard.displayName = 'GlmToolResultCard';

/** glm_block mcp — data.metadata IS the RW renderer's record
 *  (name/arguments/result/status/mcp_server/duration). */
export const GlmMcpCard = memo(function GlmMcpCard({ segment, streaming = false }: GlmSegmentProps) {
  if (segment.kind !== 'mcp') return null;
  const meta = (segment.data.metadata ?? {}) as Record<string, unknown>;
  const name = typeof meta.name === 'string' ? meta.name : 'mcp';
  const rawArgs =
    meta.parsed_arguments && typeof meta.parsed_arguments === 'object'
      ? (meta.parsed_arguments as Record<string, unknown>)
      : (typeof meta.arguments === 'string' ? safeJsonParse(meta.arguments, {}) : {});
  const args = rawArgs as Record<string, unknown>;
  const status = typeof meta.status === 'string' ? meta.status : undefined;
  const serverName = (meta.mcp_server as { name?: string } | undefined)?.name;
  const url =
    (args && typeof args.url === 'string' && args.url) ||
    ((meta.browser as { current_url?: string } | undefined)?.current_url ?? '');
  return (
    <ToolCallCard
      name={name}
      args={args}
      loading={status !== 'completed' && status !== 'error'}
      result={{ status } as never}
      subtitle={serverName ? `MCP · ${serverName}` : 'MCP'}
      url={typeof url === 'string' && url ? url : undefined}
      className="my-2"
      streamTail={streaming}
    />
  );
});
GlmMcpCard.displayName = 'GlmMcpCard';

/** Dispatch helper used by the message pipeline. */
export function GlmSegmentView(props: GlmSegmentProps): React.ReactNode {
  const { segment } = props;
  if (segment.kind === 'tool_call') return <GlmToolCallCard {...props} />;
  if (segment.kind === 'tool_result') return <GlmToolResultCard segment={segment} streaming={props.streaming} messageDone={props.messageDone} />;
  if (segment.kind === 'mcp') return <GlmMcpCard segment={segment} streaming={props.streaming} messageDone={props.messageDone} />;
  return null;
}

const styles = StyleSheet.create({
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 32,
  },
  resultRowGap: {
    marginBottom: 8,
  },
  resultText: {
    fontSize: 13,
    flex: 1,
  },
});
