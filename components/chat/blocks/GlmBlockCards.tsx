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
 */
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Chip, useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import type { LegacySegment } from '@/lib/blocks';
import { getToolMeta, safeJsonParse } from '@/lib/blocks';
import { ToolCallCard } from './ToolCallCard';

export interface GlmSegmentProps {
  segment: LegacySegment;
  /** Streaming — legacy cards animate their loading dot until done. */
  messageDone: boolean;
}

/** glm_block tool_call — only search/msearch/open/click are carded on the
 *  web (C4e); loading spins while data.loading && !messageDone. */
export const GlmToolCallCard = memo(function GlmToolCallCard({
  segment,
  messageDone,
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
        className="mb-2"
      />
    );
  }
  return <ToolCallCard name={name} args={args} loading={loading} className="mb-2" />;
});
GlmToolCallCard.displayName = 'GlmToolCallCard';

/** glm_block tool_result — the web shows a count row + View button opening
 *  the search panel; we render the count + favicon-less result chips (v1:
 *  count only — the sources rail already lists citations). */
export const GlmToolResultCard = memo(function GlmToolResultCard({
  segment,
}: GlmSegmentProps) {
  const [muted, foreground] = useThemeColor(['muted', 'foreground']);
  if (segment.kind !== 'tool_result') return null;
  const results = Array.isArray(segment.result) ? segment.result : [];
  const meta = getToolMeta(segment.name);
  return (
    <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
      <View style={[styles.resultRow, styles.resultRowGap]}>
        <MaterialCommunityIcons name={meta.icon} size={15} color={muted} />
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
export const GlmMcpCard = memo(function GlmMcpCard({ segment }: GlmSegmentProps) {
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
      className="mb-2"
    />
  );
});
GlmMcpCard.displayName = 'GlmMcpCard';

/** Dispatch helper used by the message pipeline. */
export function GlmSegmentView(props: GlmSegmentProps): React.ReactNode {
  const { segment } = props;
  if (segment.kind === 'tool_call') return <GlmToolCallCard {...props} />;
  if (segment.kind === 'tool_result') return <GlmToolResultCard segment={segment} messageDone={props.messageDone} />;
  if (segment.kind === 'mcp') return <GlmMcpCard segment={segment} messageDone={props.messageDone} />;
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
