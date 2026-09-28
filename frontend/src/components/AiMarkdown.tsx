/**
 * HomeTPM 1.1 · Nov 2026 · Minimal safe Markdown renderer for AI chat.
 *
 * Supports the subset actually produced by GPT for our system prompts:
 *   • Paragraphs                              (blank line separated)
 *   • Bullet lists     `- item`  /  `* item`
 *   • Ordered lists    `1. item`
 *   • Inline **bold**
 *   • Inline *italic*  (and _italic_)
 *   • Inline `code`
 *
 * Explicit non-features (safety):
 *   • NO HTML — anything that looks like a tag is rendered verbatim
 *   • NO WebView / eval / JS
 *   • NO auto-linking to arbitrary URLs — we DO NOT render <a>, we keep
 *     the URL as plain text so nothing surprising happens on tap.
 *   • NO nested lists (rare in GPT output and hard to parse safely)
 *   • NO tables, images, headings (`# ...`) — headings are rendered as
 *     bold-line to avoid gigantic web-style titles.
 *
 * Rendering targets HomeTPM's chat bubble typography: no giant headings,
 * no huge margins, line-height matches the surrounding <Text>.
 */
import React from 'react';
import { StyleSheet, Text, TextStyle, View } from 'react-native';
import { parseInline, parseBlocks, Block, Inline } from '@/src/utils/parseMarkdown';

type Props = {
  content: string;
  /** Base text colour (bubble contrast-aware). */
  color: string;
  /** Optional font size — default 15 (same as plain-text bubble). */
  fontSize?: number;
};

const InlineText: React.FC<{ tokens: Inline[]; baseStyle: TextStyle; codeBg: string }> = ({ tokens, baseStyle, codeBg }) => (
  <Text style={baseStyle}>
    {tokens.map((tok, i) => {
      switch (tok.t) {
        case 'bold':
          return <Text key={i} style={styles.bold}>{tok.v}</Text>;
        case 'italic':
          return <Text key={i} style={styles.italic}>{tok.v}</Text>;
        case 'code':
          return <Text key={i} style={[styles.code, { backgroundColor: codeBg }]}>{tok.v}</Text>;
        default:
          return <Text key={i}>{tok.v}</Text>;
      }
    })}
  </Text>
);

/**
 * Public component. Falls back to plain text on parse failure — never
 * throws so the chat can't crash on malformed AI output.
 */
export const AiMarkdown: React.FC<Props> = ({ content, color, fontSize = 15 }) => {
  const codeBg = 'rgba(127,127,127,0.18)';
  const baseStyle: TextStyle = { color, fontSize, lineHeight: fontSize + 6 };

  let blocks: Block[];
  try {
    blocks = parseBlocks(content || '');
  } catch {
    return <Text style={baseStyle} selectable>{content}</Text>;
  }
  if (blocks.length === 0) {
    return <Text style={baseStyle} selectable>{content}</Text>;
  }
  return (
    <View>
      {blocks.map((b, bi) => {
        if (b.t === 'p') {
          const tokens = parseInline(b.lines.join(' '));
          return (
            <View key={bi} style={bi > 0 ? styles.blockSpacer : undefined}>
              <InlineText tokens={tokens} baseStyle={baseStyle} codeBg={codeBg} />
            </View>
          );
        }
        if (b.t === 'ul') {
          return (
            <View key={bi} style={bi > 0 ? styles.blockSpacer : undefined}>
              {b.items.map((it, i) => (
                <View key={i} style={styles.listRow}>
                  <Text style={[baseStyle, styles.listBullet]}>•</Text>
                  <View style={{ flex: 1 }}>
                    <InlineText tokens={parseInline(it)} baseStyle={baseStyle} codeBg={codeBg} />
                  </View>
                </View>
              ))}
            </View>
          );
        }
        // ol
        return (
          <View key={bi} style={bi > 0 ? styles.blockSpacer : undefined}>
            {b.items.map((it, i) => (
              <View key={i} style={styles.listRow}>
                <Text style={[baseStyle, styles.listBullet]}>{i + 1}.</Text>
                <View style={{ flex: 1 }}>
                  <InlineText tokens={parseInline(it)} baseStyle={baseStyle} codeBg={codeBg} />
                </View>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  code: {
    fontFamily: 'Menlo',
    fontSize: 13,
    paddingHorizontal: 4,
    borderRadius: 3,
  },
  blockSpacer: { marginTop: 8 },
  listRow: { flexDirection: 'row', gap: 8, paddingLeft: 2 },
  listBullet: { fontWeight: '700', minWidth: 18 },
});

export default AiMarkdown;
