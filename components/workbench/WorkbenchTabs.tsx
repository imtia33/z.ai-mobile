/**
 * WorkbenchTabs.tsx — RN port of Amplify `app/components/ui/MobileWorkbenchTabBar.tsx`.
 *
 * Amplify anatomy kept 1:1:
 *   · rounded-lg segmented container, border + backdrop bg (h-8 desktop → 44dp, RULES.md)
 *   · per-tab pill: background-depth-1 bg, rounded-full
 *   · ACTIVE pill grows to flex 2.2 with cubic easing, reveals a bold colored label,
 *     icon tinted with the tab accent; inactive pills: icon only, muted
 * Tabs: Code | Preview | Logs — Logs is the mobile stand-in for Amplify's terminal,
 * colored with the z.ai web_dev scene purple #8945E9 (FEATURES.md §2).
 */

import { memo, useCallback } from 'react';
import { LayoutAnimation, Platform, Pressable, StyleSheet, Text, UIManager, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type { WorkbenchView } from './workspace-store';

export type { WorkbenchView };

interface TabConfig {
  value: WorkbenchView;
  icon: string; // Amplify i-ph:code / i-ph:eye → MaterialCommunityIcons
  label: string;
  color: string;
}

const TABS: TabConfig[] = [
  { value: 'code', icon: 'code-tags', label: 'Code', color: '#3b82f6' },
  { value: 'preview', icon: 'eye-outline', label: 'Preview', color: '#0698c9' },
  { value: 'logs', icon: 'console-line', label: 'Logs', color: '#8945E9' },
];

const MUTED = '#94a3b8'; // Amplify: var(--amplify-elements-item-contentDefault, #94a3b8)

// cubicEasingFn port (Amplify utils/easings [0.25, 0.1, 0.25, 1])
function animatePill(): void {
  if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  }
  LayoutAnimation.configureNext(
    LayoutAnimation.create(250, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity),
  );
}

interface WorkbenchTabsProps {
  selected: WorkbenchView;
  onSelect: (view: WorkbenchView) => void;
}

export const WorkbenchTabs = memo(({ selected, onSelect }: WorkbenchTabsProps) => {
  const handleSelect = useCallback(
    (view: WorkbenchView) => {
      if (view === selected) return;
      animatePill();
      onSelect(view);
    },
    [selected, onSelect],
  );

  return (
    <View style={styles.container}>
      {TABS.map((tab) => {
        const isActive = selected === tab.value;
        return (
          <Pressable
            key={tab.value}
            onPress={() => handleSelect(tab.value)}
            accessibilityRole="button"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: isActive }}
            style={[styles.pill, { flex: isActive ? 2.2 : 1 }]} // Amplify: animate flex 2.2
          >
            <Icon
              name={tab.icon}
              size={20}
              color={isActive ? tab.color : MUTED}
              style={styles.icon}
            />
            {/* Label — only mounts when active to avoid layout leaks (Amplify comment) */}
            {isActive && (
              <Text numberOfLines={1} style={[styles.label, { color: tab.color }]}>
                {tab.label}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 44,
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(17, 18, 22, 0.85)', // amplify-elements-background-depth-1
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(148, 163, 184, 0.25)', // borderColor/40
  },
  pill: {
    height: 36,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 18, 22, 0.95)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  icon: { flexShrink: 0 },
  label: {
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 6,
    marginRight: 10,
  },
});
