/**
 * 生长曲线图（M3a）：react-native-svg 自绘。
 *
 * - 横轴 = 月龄 0..xMax（按当前指标测量点的范围裁剪），纵轴 = 指标值；
 *   纵轴画整齐步长的等距刻度与淡网格线（用 border token），横轴刻度等距
 *   （不拿最大值硬凑末刻度）；步长与刻度值由 growthModel 的
 *   yTicksFor / xTicksFor 决定（纯函数，tests/growth.test.ts 有单测）；
 * - 5 条参考线 P3/P15/P50/P85/P97（PERCENTILE_LINES 顺序），固定配色、
 *   色相彼此明显拉开；P50 用主玫瑰色实线最醒目，其余为细虚线；
 *   身高-年龄在 24 月处按官方台阶出现一个向下的折点（躺卧身长 → 站立身高），
 *   不是绘制错误；
 * - 测量点：范围内 = 琥珀色实心圆；超出 y 范围 = 夹到上/下边缘并画成灰色
 *   空心三角（形状与颜色都不同；点详情仍显示真实数值，见 growthModel.ts）；
 * - 参考线的颜色是固定常量（不随主题变化），冒烟脚本按这些 RGB 值在
 *   growth-chart 区域内做像素统计，证明线真的画出来了（SVG 不进无障碍树，
 *   像素证据是唯一可靠的验证通道）；
 * - 无障碍：外层容器 accessibilityLabel 描述当前指标与点数；SVG 内部线条
 *   不设置任何 accessibility 属性——react-native-svg 元素默认不进入
 *   无障碍树，纯装饰线条对读屏器不可见（符合本页设计）。
 *
 * 坐标轴范围与参考线采样由 growthModel.computeChartGeometry 算好经 props 传入
 * （页面与图表共享同一份几何，点详情的「超出范围」标注因此与绘制一致）。
 */

import { useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Line, Polygon, Polyline, Text as SvgText } from 'react-native-svg';

import { PERCENTILE_LINES, type Indicator } from '../logic/who.ts';
import {
  clampToY,
  type ChartGeometry,
  type GrowthPoint,
  xTicksFor,
  yTicksFor,
} from './growthModel.ts';
import { spacing } from '../theme/tokens.ts';
import { useTokens } from '../theme/useTokens.ts';

/** 参考线固定配色（P3/P15/P50/P85/P97）：紫 / 青 / 玫瑰(主色) / 琥珀 / 蓝 */
const LINE_COLORS: ReadonlyArray<string> = [
  '#7B4EA8',
  '#1E7874',
  '#C33F58',
  '#B45309',
  '#2563EB',
];
/** P50 在 PERCENTILE_LINES 里的下标（最醒目的一条：实线 + 加粗） */
const P50_INDEX = 2;

/** 测量点固定色：琥珀实心圆（浅/深主题都可见；与所有参考线颜色不同） */
const POINT_COLOR = '#FFB020';
/** 超出范围的测量点：灰色空心三角（与正常点形状、颜色都不同） */
const OUT_OF_RANGE_COLOR = '#9CA3AF';

export function GrowthChart({
  indicator,
  label,
  points,
  geometry,
  selectedId,
  onSelectPoint,
}: {
  indicator: Indicator;
  /** 无障碍标签里的指标名（如「体重-年龄」） */
  label: string;
  /** 全部测量点（本组件内部按当前指标过滤） */
  points: readonly GrowthPoint[];
  /** computeChartGeometry 算好的坐标轴范围与参考线采样 */
  geometry: ChartGeometry;
  selectedId: string | null;
  onSelectPoint: (recordId: string | null) => void;
}) {
  const { tokens } = useTokens();
  const window = useWindowDimensions();

  const svgWidth = Math.max(240, window.width - spacing.lg * 2);
  const svgHeight = 320;
  // 绘图区（SVG 内边距）：左侧留给纵轴刻度，右侧留给 P* 线尾标签
  const plotLeft = 44;
  const plotRight = svgWidth - 36;
  const plotTop = 12;
  const plotBottom = svgHeight - 30;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const mine = useMemo(
    () => points.filter((p) => p.indicator === indicator),
    [points, indicator],
  );

  const { xMax, samples, yDomain } = geometry;
  const xOf = (m: number) => plotLeft + (m / xMax) * plotW;
  const yOf = (v: number) =>
    plotBottom - ((v - yDomain.min) / (yDomain.max - yDomain.min)) * plotH;

  // 5 条折线的点串（逐月采样连线）
  const polylines = PERCENTILE_LINES.map((_, li) =>
    samples.map((row, i) => `${xOf(i)},${yOf(row[li]).toFixed(2)}`).join(' '),
  );

  // 横轴刻度：整齐步长（1/2/3/6/12 月）等距铺开，不拿 xMax 硬凑末刻度
  const xTicks = xTicksFor(xMax);
  // 纵轴刻度：范围内整齐步长的等距刻度，同时是淡网格线的位置
  //（原先只有上下两个端点标签，中间无数值可读）
  const yTicks = yTicksFor(yDomain.min, yDomain.max);

  const lineLabel = (li: number) => {
    const lastV = samples[samples.length - 1][li];
    // 线尾标签 y 夹在绘图区内，避免相邻标签重叠出界
    const y = Math.min(plotBottom - 4, Math.max(plotTop + 8, yOf(lastV)));
    return { x: plotRight + 4, y: y + 4 };
  };

  return (
    <View
      testID="growth-chart"
      style={[styles.chart, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
      accessibilityLabel={`生长曲线：${label}，${mine.length}个测量点`}>
      <Svg width={svgWidth} height={svgHeight}>
        {/* 坐标轴（纯装饰，不进无障碍树） */}
        <Line x1={plotLeft} y1={plotTop} x2={plotLeft} y2={plotBottom} stroke={tokens.border} strokeWidth={1} />
        <Line x1={plotLeft} y1={plotBottom} x2={plotRight} y2={plotBottom} stroke={tokens.border} strokeWidth={1} />

        {/* 5 条参考线：P50 实线加粗，其余细虚线 */}
        {polylines.map((pts, li) => (
          <Polyline
            key={PERCENTILE_LINES[li]}
            points={pts}
            fill="none"
            stroke={LINE_COLORS[li]}
            strokeWidth={li === P50_INDEX ? 3 : 1.5}
            strokeDasharray={li === P50_INDEX ? undefined : '5,4'}
          />
        ))}

        {/* 线尾 P* 标签（数据标识；与线同色） */}
        {PERCENTILE_LINES.map((pct, li) => (
          <SvgText
            key={`label-${pct}`}
            x={lineLabel(li).x}
            y={lineLabel(li).y}
            fill={LINE_COLORS[li]}
            fontSize={11}
            fontWeight="bold"
            textAnchor="start">
            {`P${pct}`}
          </SvgText>
        ))}

        {/* 纵轴网格线 + 刻度标签：位置来自 yTicksFor（整齐步长、等距）。
            网格线用 border token（远淡于五条参考线，不抢视觉焦点），
            标签按数据精度保留 1 位小数（体重 / 头围 / 身高均为 1 位） */}
        {yTicks.map((v) => (
          <Line
            key={`grid-${v}`}
            x1={plotLeft}
            y1={yOf(v)}
            x2={plotRight}
            y2={yOf(v)}
            stroke={tokens.border}
            strokeWidth={1}
          />
        ))}
        {yTicks.map((v) => (
          <SvgText
            key={`ylabel-${v}`}
            x={plotLeft - 6}
            y={yOf(v) + 3.5}
            fill={tokens.textSecondary}
            fontSize={10}
            textAnchor="end">
            {v.toFixed(1)}
          </SvgText>
        ))}

        {/* 横轴刻度（月龄）+ 轴标题 */}
        {xTicks.map((m) => (
          <SvgText key={`x-${m}`} x={xOf(m)} y={plotBottom + 16} fill={tokens.textSecondary} fontSize={10} textAnchor="middle">
            {String(m)}
          </SvgText>
        ))}
        <SvgText x={plotRight} y={plotBottom + 28} fill={tokens.textMuted} fontSize={10} textAnchor="end">
          月龄（月）
        </SvgText>

        {/* 测量点：范围内实心圆，越界夹到边缘画灰色三角（详情显示真实数值） */}
        {mine.map((p) => {
          const cx = xOf(p.ageMonths);
          const { y, state } = clampToY(p.value, yDomain.min, yDomain.max);
          const cy = yOf(y);
          const selected = p.recordId === selectedId;
          if (state === 'in') {
            return (
              <Circle
                key={p.recordId}
                cx={cx}
                cy={cy}
                r={selected ? 8 : 5}
                fill={POINT_COLOR}
                stroke={selected ? tokens.primary : '#FFFFFF'}
                strokeWidth={selected ? 2.5 : 1.5}
                onPress={() => onSelectPoint(selected ? null : p.recordId)}
              />
            );
          }
          return (
            <Polygon
              key={p.recordId}
              points={`${cx},${cy - 7} ${cx - 7},${cy + 6} ${cx + 7},${cy + 6}`}
              fill="none"
              stroke={OUT_OF_RANGE_COLOR}
              strokeWidth={2}
              onPress={() => onSelectPoint(selected ? null : p.recordId)}
            />
          );
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
});
