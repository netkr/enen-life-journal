#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""migrate_babylife_xlsx.py 纯逻辑函数的单元测试（不依赖真实 xlsx 文件）。

运行：
    python3 -m unittest discover -s scripts -p 'test_*.py' -v
    python3 scripts/test_migrate_babylife_xlsx.py
"""

import ast
import json
import re
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from migrate_babylife_xlsx import (
    APP_ENUM_OPTIONS,
    APP_EXPECTED_DETAIL_KEYS,
    APP_EXPECTED_UNIT,
    APP_SIDE_VALUES,
    DURATION_TYPE_IDS,
    Migrator,
    _named_handler,
    assert_output_invariants,
    assert_output_schema,
    build_backup,
    build_report,
    classify_note,
    column_index_from_ref,
    duration_exceeds_tolerance,
    normalize_text,
    parse_datetime_ms,
    parse_duration_minutes,
    parse_minutes_loose,
    parse_tz_offset,
    parse_value_unit,
    slugify,
)

TZ8 = timezone(timedelta(hours=8))
DIAPER_WORDS = ('膏', '干', '稀')

# 金标准（复盘落地 A）：由 App 侧 buildBackup 的真实产物经 describeShape 生成，
# 存放于 tests/golden/backup-min.shape.json（生成：UPDATE_GOLDEN=1 npm test，
# 见 tests/backupShape.test.ts）。两侧形状描述器的规则必须完全一致。
GOLDEN_SHAPE_PATH = (Path(__file__).resolve().parent.parent
                     / 'tests' / 'golden' / 'backup-min.shape.json')


def describe_shape(value):
    """与 src/logic/backupShape.ts 的 describeShape **完全同规则**的形状描述器。

    规则（任何一侧不得单方面加规则，否则两侧比对失去意义）：
    - null → "null"；str/bool/int/float → "string"/"boolean"/"number"
    - 数组 → {'array': 首个元素的形状}；空数组 → {'array': 'empty'}
    - 对象 → {'object': {键按字典序: 形状}}
    - 其他类型 → 抛 TypeError，绝不静默归类
    注意 bool 必须在 int 之前判断（bool 是 int 的子类）。
    """
    if value is None:
        return 'null'
    if isinstance(value, str):
        return 'string'
    if isinstance(value, bool):
        return 'boolean'
    if isinstance(value, (int, float)):
        return 'number'
    if isinstance(value, list):
        if not value:
            return {'array': 'empty'}
        return {'array': describe_shape(value[0])}
    if isinstance(value, dict):
        return {'object': {key: describe_shape(value[key]) for key in sorted(value)}}
    raise TypeError('describe_shape 收到不支持的类型: %r（形状未知，绝不静默归类）' % type(value))


def _first_shape_diff(actual, golden, path=''):
    """返回 actual 与 golden 的第一处形状差异 (path, actual, golden) 或 None。

    与 src/logic/backupShape.ts 的 firstShapeDiff 同规则：对象键用 `a.b`，
    数组元素（形状只取首个）用 `a[0].b`，「有元素 vs 空」差异报告在数组本身。
    """
    actual_is_prim = isinstance(actual, str)
    golden_is_prim = isinstance(golden, str)
    if actual_is_prim or golden_is_prim:
        return None if actual == golden else (path or '<root>', actual, golden)
    if ('array' in actual) != ('array' in golden):
        return (path or '<root>', actual, golden)
    if 'array' in actual:
        a, g = actual['array'], golden['array']
        if a == 'empty' or g == 'empty':
            return None if a == g else (path or '<root>', actual, golden)
        return _first_shape_diff(a, g, path + '[0]')
    actual_obj, golden_obj = actual['object'], golden['object']
    for key in sorted(set(actual_obj) | set(golden_obj)):
        child = key if path == '' else path + '.' + key
        if key not in actual_obj or key not in golden_obj:
            return (child, actual_obj.get(key, '<键缺失>'), golden_obj.get(key, '<键缺失>'))
        deeper = _first_shape_diff(actual_obj[key], golden_obj[key], child)
        if deeper is not None:
            return deeper
    return None


def epoch_ms(year, month, day, hour, minute, second=0):
    dt = datetime(year, month, day, hour, minute, second, tzinfo=TZ8)
    return int(round(dt.timestamp() * 1000))


class TestParseDurationMinutes(unittest.TestCase):
    def test_task_examples(self):
        self.assertEqual(parse_duration_minutes('10小时30分钟'), 630)
        self.assertEqual(parse_duration_minutes('31分钟'), 31)
        self.assertEqual(parse_duration_minutes('2小时28分钟'), 148)
        self.assertEqual(parse_duration_minutes('1小时'), 60)

    def test_multi_digit_and_zero(self):
        self.assertEqual(parse_duration_minutes('12小时05分钟'), 725)
        self.assertEqual(parse_duration_minutes('100分钟'), 100)
        self.assertEqual(parse_duration_minutes('0分钟'), 0)
        self.assertEqual(parse_duration_minutes('0小时0分钟'), 0)

    def test_whitespace_tolerated(self):
        self.assertEqual(parse_duration_minutes(' 31分钟 '), 31)
        self.assertEqual(parse_duration_minutes('10 小时 30 分钟'), 630)

    def test_invalid_returns_none(self):
        self.assertIsNone(parse_duration_minutes(''))
        self.assertIsNone(parse_duration_minutes(None))
        self.assertIsNone(parse_duration_minutes('30'))          # 纯数字，缺单位
        self.assertIsNone(parse_duration_minutes('10小时30'))     # 缺「分钟」
        self.assertIsNone(parse_duration_minutes('abc'))
        self.assertIsNone(parse_duration_minutes('4 ml'))        # 数值+单位不是时长


class TestParseValueUnit(unittest.TestCase):
    def test_task_examples(self):
        self.assertEqual(parse_value_unit('70 ml'), (70.0, 'ml'))
        self.assertEqual(parse_value_unit('15 ml'), (15.0, 'ml'))
        self.assertEqual(parse_value_unit('2 ml'), (2.0, 'ml'))

    def test_other_units(self):
        self.assertEqual(parse_value_unit('36.8 ℃'), (36.8, '℃'))
        self.assertEqual(parse_value_unit('70 cm'), (70.0, 'cm'))
        self.assertEqual(parse_value_unit('9.5 kg'), (9.5, 'kg'))
        self.assertEqual(parse_value_unit('500 g'), (500.0, 'g'))
        self.assertEqual(parse_value_unit('70ml'), (70.0, 'ml'))
        self.assertEqual(parse_value_unit('70 ML'), (70.0, 'ml'))

    def test_bare_number(self):
        self.assertEqual(parse_value_unit('70'), (70.0, None))

    def test_invalid_returns_none(self):
        self.assertIsNone(parse_value_unit('4分钟'))   # 时长文本不走数值解析
        self.assertIsNone(parse_value_unit(''))
        self.assertIsNone(parse_value_unit(None))
        self.assertIsNone(parse_value_unit('abc'))
        self.assertIsNone(parse_value_unit('ml'))
        self.assertIsNone(parse_value_unit('70 ml extra'))


class TestClassifyNote(unittest.TestCase):
    def test_pee_numeric_and_empty(self):
        self.assertEqual(classify_note('2'), ('count', 2))
        self.assertEqual(classify_note('\n3'), ('count', 3))
        self.assertEqual(classify_note('4\n'), ('count', 4))
        self.assertEqual(classify_note(''), ('empty', None))
        self.assertEqual(classify_note('   '), ('empty', None))

    def test_diaper_consistency_and_count_mixed(self):
        self.assertEqual(classify_note('膏', DIAPER_WORDS), ('consistency', '膏'))
        self.assertEqual(classify_note(' 稀\n', DIAPER_WORDS), ('consistency', '稀'))
        self.assertEqual(classify_note('干', DIAPER_WORDS), ('consistency', '干'))
        self.assertEqual(classify_note('2', DIAPER_WORDS), ('count', 2))
        self.assertEqual(classify_note('', DIAPER_WORDS), ('empty', None))

    def test_other_text(self):
        self.assertEqual(classify_note('红屁股', DIAPER_WORDS), ('other', '红屁股'))
        self.assertEqual(classify_note('膏', ()), ('other', '膏'))  # 无性状词表时不误判


class TestColumnIndexFromRef(unittest.TestCase):
    def test_task_examples(self):
        self.assertEqual(column_index_from_ref('A1'), 0)
        self.assertEqual(column_index_from_ref('H5'), 7)
        self.assertEqual(column_index_from_ref('AA1'), 26)
        self.assertEqual(column_index_from_ref('B7'), 1)

    def test_case_insensitive(self):
        self.assertEqual(column_index_from_ref('h5'), 7)

    def test_invalid_raises(self):
        self.assertRaises(ValueError, column_index_from_ref, '1A')
        self.assertRaises(ValueError, column_index_from_ref, '')
        self.assertRaises(ValueError, column_index_from_ref, None)


class TestParseDatetimeMs(unittest.TestCase):
    def test_with_seconds(self):
        self.assertEqual(parse_datetime_ms('2025-06-15 21:30:26', TZ8),
                         epoch_ms(2025, 6, 15, 21, 30, 26))

    def test_without_seconds(self):
        self.assertEqual(parse_datetime_ms('2025-06-16 08:00', TZ8),
                         epoch_ms(2025, 6, 16, 8, 0))

    def test_whitespace_tolerated(self):
        self.assertEqual(parse_datetime_ms(' 2025-06-15 21:30:26 ', TZ8),
                         epoch_ms(2025, 6, 15, 21, 30, 26))

    def test_other_timezone(self):
        tz = timezone(timedelta(hours=-5))
        self.assertEqual(parse_datetime_ms('2025-06-15 21:30:26', tz),
                         int(round(datetime(2025, 6, 15, 21, 30, 26,
                                            tzinfo=timezone(timedelta(hours=-5)))
                                  .timestamp() * 1000)))

    def test_invalid_returns_none(self):
        self.assertIsNone(parse_datetime_ms('', TZ8))
        self.assertIsNone(parse_datetime_ms(None, TZ8))
        self.assertIsNone(parse_datetime_ms('2026-13-01 00:00:00', TZ8))   # 非法月份
        self.assertIsNone(parse_datetime_ms('2026/02/28 21:30', TZ8))      # 非约定的分隔符
        self.assertIsNone(parse_datetime_ms('2025-06-15', TZ8))            # 缺时间部分，不猜测
        self.assertIsNone(parse_datetime_ms('昨天晚上', TZ8))


class TestDurationCrossCheck(unittest.TestCase):
    """规则 4：结束-开始为权威值；与「时长」差 > 1 分钟才告警。"""

    def setUp(self):
        # 示例：2025-06-15 21:30:26 → 2025-06-16 08:00:00 = 10h29m34s
        self.start = epoch_ms(2025, 6, 15, 21, 30, 26)
        self.end = epoch_ms(2025, 6, 16, 8, 0, 0)

    def test_rounded_duration_within_tolerance(self):
        # 「时长」10小时30分钟 = 630 分钟，时间差 10h29m34s，差 26 秒 ≤ 1 分钟 → 不告警
        self.assertFalse(duration_exceeds_tolerance(630, self.start, self.end))

    def test_real_mismatch_warns(self):
        self.assertTrue(duration_exceeds_tolerance(600, self.start, self.end))

    def test_exact_tolerance_boundary(self):
        # 「时长」630 分钟 = 37800000ms；时间差比它多恰好 60000ms → 不告警；多 60001ms → 告警
        self.assertFalse(duration_exceeds_tolerance(630, 0, 37860000))
        self.assertTrue(duration_exceeds_tolerance(630, 0, 37860001))

    def test_missing_inputs_never_warn(self):
        self.assertFalse(duration_exceeds_tolerance(None, 0, 1))
        self.assertFalse(duration_exceeds_tolerance(630, None, 1))
        self.assertFalse(duration_exceeds_tolerance(630, 0, None))


class TestNormalizeText(unittest.TestCase):
    def test_newline_replaced_and_stripped(self):
        self.assertEqual(normalize_text('  a\nb  '), 'a b')
        self.assertEqual(normalize_text('\n3'), '3')
        self.assertEqual(normalize_text('4\n'), '4')
        self.assertEqual(normalize_text('a\r\nb'), 'a b')

    def test_none_and_plain(self):
        self.assertEqual(normalize_text(None), '')
        self.assertEqual(normalize_text('膏'), '膏')


class TestSlugify(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(slugify('DHA'), 'dha')
        self.assertEqual(slugify('晒太阳'), '晒太阳')
        self.assertEqual(slugify('Baby Oil'), 'baby-oil')

    def test_empty_result(self):
        self.assertEqual(slugify('!!!'), '')


class TestParseTzOffset(unittest.TestCase):
    def test_valid(self):
        self.assertEqual(parse_tz_offset('+08:00'), timezone(timedelta(hours=8)))
        self.assertEqual(parse_tz_offset('-05:30'), timezone(timedelta(hours=-5, minutes=-30)))
        self.assertEqual(parse_tz_offset('+0800'), timezone(timedelta(hours=8)))

    def test_invalid_raises(self):
        self.assertRaises(ValueError, parse_tz_offset, '08:00')
        self.assertRaises(ValueError, parse_tz_offset, 'abc')


class TestParseMinutesLoose(unittest.TestCase):
    """左侧/右侧时长列：实测为裸分钟数，也容忍中文时长格式。"""

    def test_bare_and_chinese(self):
        self.assertEqual(parse_minutes_loose('4'), 4)
        self.assertEqual(parse_minutes_loose('226'), 226)
        self.assertEqual(parse_minutes_loose('4分钟'), 4)
        self.assertEqual(parse_minutes_loose('10小时30分钟'), 630)

    def test_invalid(self):
        self.assertIsNone(parse_minutes_loose(''))
        self.assertIsNone(parse_minutes_loose(None))
        self.assertIsNone(parse_minutes_loose('abc'))
        self.assertIsNone(parse_minutes_loose('-4'))


class TestBreastfeedHandler(unittest.TestCase):
    """母乳行级规则：类型/侧别、瓶喂、缺结束时间反推、空选项、裸分钟。"""

    def setUp(self):
        self.mig = Migrator(TZ8)

    def test_direct_side_mapping(self):
        start = epoch_ms(2025, 6, 16, 2, 45)
        rec = self.mig._h_breast('母乳（恩恩）', 2,
                                 {'开始时间': '2025-06-16 02:45:00',
                                  '结束时间': '2025-06-16 02:49:00',
                                  '量': '4分钟', '选项': '左侧'}, start)
        self.assertEqual(rec['typeId'], 'breastfeed')
        self.assertEqual(rec['side'], 'left')
        self.assertEqual(rec['endedAt'], epoch_ms(2025, 6, 16, 2, 49))
        # 源「量」只用于缺结束时间时的反推；statedMinutes 是 breastfeed
        # inputSchema（src/db/seed.ts）外的键，不得写入 detail
        self.assertIsNone(rec['detail'])

    def test_bottle_becomes_volume(self):
        rec = self.mig._h_breast('母乳（恩恩）', 3,
                                 {'开始时间': '2025-06-16 10:05:00',
                                  '量': '70 ml', '选项': '瓶喂'},
                                 epoch_ms(2025, 6, 16, 10, 5))
        self.assertEqual(rec['typeId'], 'breastmilk_bottle')
        self.assertIsNone(rec['side'])
        self.assertEqual(rec['amount'], 70.0)
        self.assertEqual(rec['unit'], 'ml')
        # 非时长类型（volume）：endedAt 一律 == startedAt，不留 null
        # （PRD §5「实现约定」：ended_at IS NULL 唯一表示进行中）
        self.assertEqual(rec['endedAt'], epoch_ms(2025, 6, 16, 10, 5))

    def test_missing_end_derived_from_qty_with_warning(self):
        start = epoch_ms(2025, 6, 16, 2, 45)
        rec = self.mig._h_breast('母乳（恩恩）', 4,
                                 {'开始时间': '2025-06-16 02:45:00',
                                  '量': '4分钟', '选项': '右侧'}, start)
        self.assertEqual(rec['endedAt'], start + 4 * 60000)
        self.assertTrue(any(w['category'] == 'derived_end_time'
                            for w in self.mig.warnings))

    def test_empty_option_still_breastfeed_with_null_side(self):
        rec = self.mig._h_breast('母乳（恩恩）', 5,
                                 {'开始时间': '2026-04-29 21:18:00',
                                  '结束时间': '2026-04-29 21:26:00',
                                  '量': '8分钟', '选项': ''},
                                 epoch_ms(2026, 4, 29, 21, 18))
        self.assertEqual(rec['typeId'], 'breastfeed')
        self.assertIsNone(rec['side'])
        self.assertTrue(any(w['category'] == 'option_missing'
                            for w in self.mig.warnings))

    def test_unknown_option_skips_row(self):
        rec = self.mig._h_breast('母乳（恩恩）', 6,
                                 {'开始时间': '2025-06-16 10:05:00', '选项': '??'},
                                 epoch_ms(2025, 6, 16, 10, 5))
        self.assertIsNone(rec)
        self.assertTrue(any(w['category'] == 'option_unknown'
                            for w in self.mig.warnings))

    def test_left_minutes_bare_number(self):
        rec = self.mig._h_breast('母乳（恩恩）', 7,
                                 {'开始时间': '2026-04-29 10:51:00',
                                  '结束时间': '2026-04-29 10:57:43',
                                  '量': '6分钟', '选项': '左侧',
                                  '左侧时长': '6'},
                                 epoch_ms(2026, 4, 29, 10, 51))
        self.assertEqual(json.loads(rec['detail'])['leftMinutes'], 6)


class TestMissingSourceWarnings(unittest.TestCase):
    """源单元格为空 → missing_source_*；有内容但解析失败 → 原有告警，两类不合并。"""

    def setUp(self):
        self.mig = Migrator(TZ8)

    def test_water_empty_volume_warns_missing_source_value(self):
        rec = self.mig._h_water('喝水（恩恩）', 2,
                                {'时间': '2025-06-16 10:00:00', '量': ''},
                                epoch_ms(2025, 6, 16, 10, 0))
        self.assertIsNone(rec['amount'])   # 保持缺失，不用 0 补
        self.assertIsNone(rec['unit'])
        self.assertEqual([w['category'] for w in self.mig.warnings],
                         ['missing_source_value'])

    def test_bottle_empty_volume_warns_missing_source_value(self):
        rec = self.mig._h_breast('母乳（恩恩）', 2,
                                 {'开始时间': '2025-06-16 10:05:00',
                                  '量': '', '选项': '瓶喂'},
                                 epoch_ms(2025, 6, 16, 10, 5))
        self.assertEqual(rec['typeId'], 'breastmilk_bottle')
        self.assertIsNone(rec['amount'])
        self.assertEqual([w['category'] for w in self.mig.warnings],
                         ['missing_source_value'])

    def test_unparseable_volume_still_value_invalid(self):
        rec = self.mig._h_water('喝水（恩恩）', 2,
                                {'时间': '2025-06-16 10:00:00', '量': 'abc'},
                                epoch_ms(2025, 6, 16, 10, 0))
        self.assertIsNone(rec['amount'])
        self.assertEqual([w['category'] for w in self.mig.warnings],
                         ['value_invalid'])   # 解析失败不归入 missing_source_value

    def test_solid_empty_name_warns_missing_source_name(self):
        rec = self.mig._h_solid('辅食（恩恩）', 2,
                                {'时间': '2025-06-16 12:00:00',
                                 '结束时间': '2025-06-16 12:10:00', '名称': ''},
                                epoch_ms(2025, 6, 16, 12, 0))
        self.assertEqual(rec['typeId'], 'solid')
        self.assertIsNone(rec['detail'])   # detail.name 缺失 → null，不用空串补
        self.assertEqual([w['category'] for w in self.mig.warnings],
                         ['missing_source_name'])

    def test_medication_empty_name_warns_missing_source_name(self):
        rec = _named_handler('medication', 'drugName')(
            self.mig, '用药（恩恩）', 2,
            {'时间': '2025-06-16 09:00:00', '名称': ''},
            epoch_ms(2025, 6, 16, 9, 0))
        self.assertEqual(rec['typeId'], 'medication')
        self.assertIsNone(rec['detail'])
        self.assertEqual([w['category'] for w in self.mig.warnings],
                         ['missing_source_name'])

    def test_report_shows_raw_even_when_empty_for_new_categories(self):
        self.mig.warn('missing_source_value', '喝水（恩恩）', 5, '「量」为空', raw='')
        report = build_report('x.xlsx', 'hash', '+08:00', 'now', self.mig,
                              {'records': []})
        self.assertIn("[missing_source_value] 喝水（恩恩） 第5行", report)
        self.assertIn("｜原始: ''", report)

    def test_report_rendering_of_existing_categories_unchanged(self):
        self.mig.warn('option_missing', '母乳（恩恩）', 9, '母乳「选项」为空')
        report = build_report('x.xlsx', 'hash', '+08:00', 'now', self.mig,
                              {'records': []})
        self.assertIn('[option_missing] 母乳（恩恩） 第9行: 母乳「选项」为空\n', report)
        self.assertNotIn('原始', report)   # 既有类别空 raw 仍不显示「原始」段


class TestBackupShape(unittest.TestCase):
    """build_backup 产物必须与 src/logic/backup.ts 的 BackupFile 逐字段同形。

    曾因「只对齐 format 字符串、字段形状不同」被 App 的 parseBackup 整包拒绝
    （缺 appVersion、baby 缺 createdAt/updatedAt、settings 是对象、records[]
    .detail 是嵌套对象）——本类锁死外层形状，防止回退。
    """

    def setUp(self):
        self.mig = Migrator(TZ8)
        rec = self.mig._h_pee('小便（恩恩）', 2,
                              {'时间': '2025-06-16 10:00:00', '备注': '2'},
                              epoch_ms(2025, 6, 16, 10, 0))
        rec['_seq'] = 1  # 真实流程里由 process_sheet 写入
        self.mig.records.append(rec)
        self.mig._register_custom_type('晒太阳')
        self.now_ms = epoch_ms(2026, 11, 18, 8, 0)
        self.backup = build_backup('2026-11-18T00:00:00+00:00', '1.0.0',
                                   self.now_ms, self.mig, '恩恩')

    def test_top_level_keys_exactly_match_schema(self):
        self.assertEqual(
            sorted(self.backup.keys()),
            ['activityTypes', 'appVersion', 'baby', 'countdowns', 'exportedAt',
             'format', 'notes', 'records', 'reminders', 'schemaVersion',
             'settings'])

    def test_app_version_string_and_settings_array(self):
        self.assertEqual(self.backup['appVersion'], '1.0.0')
        self.assertEqual(self.backup['settings'], [])
        self.assertEqual(self.backup['reminders'], [])
        # 倒数日（2026-11-24）：迁移不产出这类内容，但字段必须在且是空数组
        self.assertEqual(self.backup['countdowns'], [])
        # 备忘录（2026-11-25 v3）：同上，字段必须在且是空数组
        self.assertEqual(self.backup['notes'], [])

    def test_baby_has_timestamps_and_no_extra_id(self):
        baby = self.backup['baby']
        self.assertEqual(
            sorted(baby.keys()),
            ['avatarKey', 'birthdayDate', 'birthdayTime', 'createdAt',
             'gender', 'name', 'note', 'updatedAt'])
        self.assertEqual(baby['createdAt'], self.now_ms)
        self.assertEqual(baby['updatedAt'], self.now_ms)

    def test_custom_activity_type_has_all_schema_fields(self):
        (t,) = self.backup['activityTypes']
        self.assertEqual(
            sorted(t.keys()),
            ['colorKey', 'createdAt', 'groupKey', 'iconKey', 'id', 'inputSchema',
             'isBuiltin', 'isDeleted', 'isEnabled', 'metricKind', 'name',
             'showOnHome', 'sortOrder', 'unit', 'updatedAt', 'userModified'])
        self.assertEqual(t['metricKind'], 'count')
        self.assertEqual(t['isBuiltin'], 0)
        self.assertEqual(t['isEnabled'], 1)

    def test_record_has_all_keys_and_detail_is_json_string_or_null(self):
        (rec,) = self.backup['records']
        self.assertEqual(
            sorted(rec.keys()),
            ['amount', 'count', 'createdAt', 'detail', 'endedAt', 'id',
             'isDeleted', 'note', 'side', 'startedAt', 'typeId', 'unit',
             'updatedAt'])
        self.assertIsNone(rec['detail'])   # 小便行无 detail 内容
        self.assertEqual(rec['count'], 2)

    def test_detail_content_preserved_through_json_string(self):
        rec = self.mig._record('sleep', 1000, 2000, detail={'statedMinutes': 30})
        self.assertEqual(json.loads(rec['detail']), {'statedMinutes': 30})

    def test_empty_detail_is_null_not_missing(self):
        rec = self.mig._record('sleep', 1000, 2000, detail={})
        self.assertIn('detail', rec)
        self.assertIsNone(rec['detail'])


class TestBackupGoldenShape(unittest.TestCase):
    """金标准跨侧对齐（复盘落地 A4）。

    金标准 tests/golden/backup-min.shape.json 由 **App 侧 buildBackup 的真实
    产物**经 describeShape 生成（tests/backupShape.test.ts，UPDATE_GOLDEN=1
    写出，平时只比对）；本类用迁移脚本的**真实组装路径**（Migrator 各 _h_*
    处理器 + build_backup，不另写一份期望结构）产出 BackupFile，用同一规则的
    describe_shape 断言两边同形——两侧对着同一份由 App 真实产出的形状断言。

    ⚠ 例外（理由必须写明）：比对时对 activityTypes / settings / reminders /
    countdowns / notes 五个数组允许迁移侧为「空」（{'array': 'empty'}）。理由：迁移不产出
    它们（无自定义类型时 activityTypes 为空；settings / reminders / countdowns /
    notes 恒为空——导入时这些表用库内既有值，备份里不必带），而金标准由 App 测试库
    产出、其中它们是非空元素的形状。**非空时元素形状仍必须与金标准一致**：本用例
    通过 _h_custom 注册了一个自定义类型，activityTypes 非空 → 照常与金标准比对。
    """

    ALLOW_EMPTY_KEYS = ('activityTypes', 'settings', 'reminders', 'countdowns', 'notes')

    def setUp(self):
        mig = Migrator(TZ8)
        # 与 App 侧金标准用例（tests/backupShape.test.ts seedShapeDb）同形状的
        # 假行数据：喝水行 startedAt 最早 → 排序后 records[0]，其形状就是
        # 金标准里 records 的元素形状，必须逐字段同形（amount/unit/note 非空、
        # detail/side/count null、endedAt == startedAt）。
        rows = [
            (mig._h_water, '喝水（恩恩）', 2,
             {'时间': '2025-06-16 09:00:00', '量': '30 ml', '备注': '测试备注'},
             epoch_ms(2025, 6, 16, 9, 0)),
            (mig._h_stool, '大便（恩恩）', 3,
             {'时间': '2025-06-16 09:30:00', '描述': '少', '备注': '膏'},
             epoch_ms(2025, 6, 16, 9, 30)),
            (mig._h_pee, '小便（恩恩）', 4,
             {'时间': '2025-06-16 10:00:00', '备注': '2'},
             epoch_ms(2025, 6, 16, 10, 0)),
            (mig._h_custom, '自定义项目（恩恩）', 5,
             {'开始时间': '2025-06-16 11:00:00', '活动名称': '晒太阳', '名称或数值': ''},
             epoch_ms(2025, 6, 16, 11, 0)),
            (mig._h_sleep, '睡眠（恩恩）', 6,
             {'开始时间': '2026-03-02 21:30:26', '结束时间': '2026-03-03 07:00:00',
              '时长': '9小时30分钟'},
             epoch_ms(2026, 3, 2, 21, 30, 26)),
            (mig._h_breast, '母乳（恩恩）', 7,
             {'开始时间': '2026-03-03 02:45:00', '结束时间': '2026-03-03 02:57:00',
              '量': '12分钟', '选项': '左侧'},
             epoch_ms(2026, 3, 3, 2, 45)),
        ]
        for seq, (handler, sheet, rownum, row, start) in enumerate(rows, 1):
            rec = handler(sheet, rownum, row, start)
            rec['_seq'] = seq
            mig.records.append(rec)
        self.backup = build_backup('2026-11-18T00:00:00+00:00', '1.0.0',
                                   epoch_ms(2026, 11, 20, 8, 0), mig, '恩恩')
        self.golden = json.loads(GOLDEN_SHAPE_PATH.read_text(encoding='utf-8'))

    def _assert_golden_shape_matches(self, backup):
        actual = describe_shape(backup)
        actual_obj = dict(actual['object'])
        golden_obj = dict(self.golden['object'])
        for key in self.ALLOW_EMPTY_KEYS:
            # 例外：迁移侧该数组为空 → 允许（理由见类 docstring）；非空照常比对
            if actual_obj.get(key) == {'array': 'empty'}:
                del actual_obj[key]
                golden_obj.pop(key, None)
        diff = _first_shape_diff({'object': actual_obj}, {'object': golden_obj})
        if diff is None:
            return
        path, actual_node, golden_node = diff
        self.fail('迁移产物形状与金标准不一致，第一处差异：%s（actual=%r golden=%r）'
                  % (path, actual_node, golden_node))

    def test_golden_shape_matches(self):
        # 金标准 records 元素形状 = records[0]（describeShape 数组只取首个元素）；
        # 固定第一条是喝水行（startedAt 最早），与 App 侧 seedShapeDb 的 rec-water
        # 同形状——形状变了这里会报出 records[0].xxx 的路径。
        self.assertEqual(self.backup['records'][0]['typeId'], 'water')
        self._assert_golden_shape_matches(self.backup)

    def test_negative_missing_app_version_is_rejected(self):
        # 曾真实发生：迁移产物缺 appVersion 被 App 整包拒绝。金标准必须能抓住。
        broken = dict(self.backup)
        del broken['appVersion']
        with self.assertRaises(AssertionError) as ctx:
            self._assert_golden_shape_matches(broken)
        self.assertIn('appVersion', str(ctx.exception))

    def test_negative_settings_dict_is_rejected(self):
        # 曾真实发生：迁移把 settings 写成对象而 App 要求数组。list→dict 必须被抓住。
        broken = dict(self.backup)
        broken['settings'] = {}
        with self.assertRaises(AssertionError) as ctx:
            self._assert_golden_shape_matches(broken)
        self.assertIn('settings', str(ctx.exception))


class TestEndedAtEqualsStartedAt(unittest.TestCase):
    """非时长类型（volume/count/measure/text）endedAt 一律 == startedAt。

    PRD §5「实现约定」第三条：App 以「ended_at IS NULL」唯一表示进行中；
    非时长记录留 null 会被误判为进行中（首页出现常驻计时条，实测踩到过）。
    时长型（sleep/breastfeed）不受影响，保持真实区间。
    """

    def setUp(self):
        self.mig = Migrator(TZ8)

    def test_duration_type_ids_are_exactly_sleep_and_breastfeed(self):
        # 迁移可产出的 duration 类型全集（src/db/seed.ts metricKind='duration'）
        self.assertEqual(DURATION_TYPE_IDS, frozenset({'sleep', 'breastfeed'}))

    def test_bottle_with_source_end_is_overridden_to_started_at(self):
        # 源里瓶喂行带结束时间也不保留：volume 是瞬时事件（一律规则）
        start = epoch_ms(2025, 6, 16, 10, 5)
        rec = self.mig._h_breast('母乳（恩恩）', 2,
                                 {'开始时间': '2025-06-16 10:05:00',
                                  '结束时间': '2025-06-16 17:25:00',
                                  '量': '70 ml', '选项': '瓶喂'}, start)
        self.assertEqual(rec['typeId'], 'breastmilk_bottle')
        self.assertEqual(rec['endedAt'], start)

    def test_formula_with_source_end_is_overridden_to_started_at(self):
        start = epoch_ms(2025, 6, 16, 10, 5)
        rec = self.mig._h_formula('配方奶（恩恩）', 2,
                                  {'开始时间': '2025-06-16 10:05:00',
                                   '结束时间': '2025-06-16 10:15:00',
                                   '量': '120 ml'}, start)
        self.assertEqual(rec['typeId'], 'formula')
        self.assertEqual(rec['endedAt'], start)

    def test_water_missing_end_becomes_started_at_not_null(self):
        start = epoch_ms(2025, 6, 16, 10, 0)
        rec = self.mig._h_water('喝水（恩恩）', 2,
                                {'时间': '2025-06-16 10:00:00', '量': '30 ml'}, start)
        self.assertEqual(rec['typeId'], 'water')
        self.assertEqual(rec['endedAt'], start)

    def test_solid_missing_end_becomes_started_at_not_null(self):
        start = epoch_ms(2025, 6, 16, 12, 0)
        rec = self.mig._h_solid('辅食（恩恩）', 2,
                                {'时间': '2025-06-16 12:00:00', '名称': '米粉'}, start)
        self.assertEqual(rec['typeId'], 'solid')
        self.assertEqual(rec['endedAt'], start)

    def test_custom_count_record_ended_at_equals_started_at(self):
        start = epoch_ms(2025, 6, 16, 9, 0)
        rec = self.mig._h_custom('自定义项目（恩恩）', 2,
                                 {'开始时间': '2025-06-16 09:00:00',
                                  '结束时间': '2025-06-16 09:05:00',
                                  '活动名称': '果泥', '名称或数值': '半碗'}, start)
        self.assertEqual(rec['typeId'], 'puree')
        self.assertEqual(rec['endedAt'], start)

    def test_duration_sleep_keeps_real_end(self):
        start = epoch_ms(2025, 6, 15, 21, 30, 26)
        rec = self.mig._h_sleep('睡眠（恩恩）', 2,
                                {'开始时间': '2025-06-15 21:30:26',
                                 '结束时间': '2025-06-16 08:00:00',
                                 '时长': '10小时30分钟'}, start)
        self.assertEqual(rec['typeId'], 'sleep')
        self.assertEqual(rec['endedAt'], epoch_ms(2025, 6, 16, 8, 0, 0))
        self.assertGreater(rec['endedAt'], rec['startedAt'])

    def test_duration_breastfeed_missing_end_without_qty_stays_null(self):
        # duration 型缺结束时间且无法反推 → endedAt 保持 null + 告警；
        # 输出自检必须把它抓出来（报错退出、不产出文件）
        start = epoch_ms(2025, 6, 16, 2, 45)
        rec = self.mig._h_breast('母乳（恩恩）', 2,
                                 {'开始时间': '2025-06-16 02:45:00',
                                  '选项': '左侧'}, start)
        self.assertIsNone(rec['endedAt'])
        self.assertTrue(any(w['category'] == 'end_time_missing'
                            for w in self.mig.warnings))
        rec['id'] = 'mig-000001'
        with self.assertRaises(ValueError):
            assert_output_invariants([rec])


class TestOutputInvariantAssertions(unittest.TestCase):
    """assert_output_invariants 的三条断言逐条验证（模块头部清单）。"""

    def test_all_three_hold_on_mixed_backup(self):
        mig = Migrator(TZ8)
        rows = [
            # (handler, sheet, rownum, row, start) —— 覆盖 duration 与非 duration
            (mig._h_sleep, '睡眠（恩恩）', 2,
             {'开始时间': '2025-06-15 21:30:26', '结束时间': '2025-06-16 08:00:00',
              '时长': '10小时30分钟'}, epoch_ms(2025, 6, 15, 21, 30, 26)),
            (mig._h_breast, '母乳（恩恩）', 3,
             {'开始时间': '2025-06-16 02:45:00', '结束时间': '2025-06-16 02:49:00',
              '量': '4分钟', '选项': '左侧'}, epoch_ms(2025, 6, 16, 2, 45)),
            (mig._h_pee, '小便（恩恩）', 4,
             {'时间': '2025-06-16 03:10:00', '备注': ''}, epoch_ms(2025, 6, 16, 3, 10)),
            (mig._h_water, '喝水（恩恩）', 5,
             {'时间': '2025-06-16 09:00:00', '量': '30 ml'}, epoch_ms(2025, 6, 16, 9, 0)),
        ]
        for seq, (handler, sheet, rownum, row, start) in enumerate(rows, 1):
            rec = handler(sheet, rownum, row, start)
            rec['_seq'] = seq
            mig.records.append(rec)
        backup = build_backup('2026-11-18T00:00:00+00:00', '1.0.0',
                              epoch_ms(2026, 11, 18, 8, 0), mig, '恩恩')
        # 不抛即通过；再逐条复核三条不变量
        assert_output_invariants(backup['records'])
        for rec in backup['records']:
            self.assertIsNotNone(rec['endedAt'])
            if rec['typeId'] in DURATION_TYPE_IDS:
                self.assertGreater(rec['endedAt'], rec['startedAt'])
            else:
                self.assertEqual(rec['endedAt'], rec['startedAt'])

    def test_null_ended_at_is_rejected(self):
        rec = {'id': 'mig-000001', 'typeId': 'water',
               'startedAt': 1000, 'endedAt': None}
        with self.assertRaises(ValueError):
            assert_output_invariants([rec])

    def test_duration_ended_at_not_after_start_is_rejected(self):
        rec = {'id': 'mig-000002', 'typeId': 'sleep',
               'startedAt': 2000, 'endedAt': 2000}
        with self.assertRaises(ValueError):
            assert_output_invariants([rec])

    def test_non_duration_ended_at_ne_start_is_rejected(self):
        rec = {'id': 'mig-000003', 'typeId': 'formula',
               'startedAt': 1000, 'endedAt': 61000}
        with self.assertRaises(ValueError):
            assert_output_invariants([rec])


class TestAppExpectedTableSync(unittest.TestCase):
    """APP_EXPECTED_* 常量表必须与 App 侧权威定义逐字段一致。

    局限（如实声明）：Python 单测读不了 TS——本类中的 SEED_TS_* /
    RECORD_SCHEMA_* 是 src/db/seed.ts 与 src/components/recordSchema.ts 的
    **显式人肉拷贝**，只能守住「迁移脚本的常量表不被无意改坏」；它防不住
    「改了 TS 却两边都没同步」。因此改动 seed.ts / recordSchema.ts 时必须
    同步两处：migrate_babylife_xlsx.py 的常量表 + 本类的显式拷贝
    （两处的头部注释都写明了这一同步义务）。
    """

    # ↓↓ 显式拷贝：src/db/seed.ts BUILTIN_ACTIVITY_TYPES 的 inputSchema 列
    #    （JSON 数组字符串；null → 空集合）。改动 seed.ts 时必须同步此处。
    SEED_TS_INPUT_SCHEMA = {
        'sleep': (),
        'breastfeed': ('leftMinutes', 'rightMinutes', 'startSide'),
        'formula': (),
        'breastmilk_bottle': (),
        'solid': ('foodName', 'amountRatio'),
        'water': (),
        'pee': ('amountRatio',),
        'diaper': ('diaperKind',),
        'stool': ('amountRatio', 'consistency', 'color'),
        'vitamin_ad': ('dosage',),
        'iron': ('dosage',),
        'bath': (),
        'pump': ('durationMinutes',),
        'puree': ('dosage',),
        'calcium': ('dosage',),
        'dha': ('dosage',),
        'temperature': ('method',),
        'medication': ('drugName', 'dosage', 'route'),
        'vaccine': ('vaccineName', 'doseNumber', 'site'),
        'symptom': ('symptom', 'severity'),
        'height': (),
        'weight': (),
        'head_circumference': (),
    }

    # ↓↓ 显式拷贝：src/db/seed.ts BUILTIN_ACTIVITY_TYPES 的 unit 列。
    #    改动 seed.ts 时必须同步此处。
    SEED_TS_UNIT = {
        'sleep': None,
        'breastfeed': None,
        'formula': 'ml',
        'breastmilk_bottle': 'ml',
        'solid': None,
        'water': 'ml',
        'pee': None,
        'diaper': None,
        'stool': None,
        'vitamin_ad': None,
        'iron': None,
        'bath': None,
        'pump': 'ml',
        'puree': None,
        'calcium': None,
        'dha': None,
        'temperature': '℃',
        'medication': None,
        'vaccine': None,
        'symptom': None,
        'height': 'cm',
        'weight': 'kg',
        'head_circumference': 'cm',
    }

    # ↓↓ 显式拷贝：src/components/recordSchema.ts 的 DETAIL_PILL_OPTIONS。
    #    改动 recordSchema.ts 时必须同步此处。
    RECORD_SCHEMA_PILL_OPTIONS = {
        'amountRatio': ('少', '中', '多'),
        'consistency': ('膏', '干', '稀'),
        'color': ('黄', '绿', '棕', '黑', '白'),
        'method': ('腋', '额', '耳', '肛'),
        'severity': ('轻', '中', '重'),
    }

    def test_detail_keys_match_seed_ts_input_schema(self):
        self.assertEqual(
            APP_EXPECTED_DETAIL_KEYS,
            {tid: frozenset(keys) for tid, keys in self.SEED_TS_INPUT_SCHEMA.items()})

    def test_unit_match_seed_ts_unit_column(self):
        self.assertEqual(APP_EXPECTED_UNIT, self.SEED_TS_UNIT)

    def test_enum_options_match_record_schema_ts(self):
        self.assertEqual(
            APP_ENUM_OPTIONS,
            {key: tuple(opts) for key, opts in self.RECORD_SCHEMA_PILL_OPTIONS.items()})

    def test_table_covers_exactly_23_builtin_types(self):
        # seed.ts 恰好 23 项内置类型；三张表的键集合必须完全一致且无多余
        self.assertEqual(len(self.SEED_TS_INPUT_SCHEMA), 23)
        self.assertEqual(set(APP_EXPECTED_DETAIL_KEYS), set(self.SEED_TS_INPUT_SCHEMA))
        self.assertEqual(set(APP_EXPECTED_UNIT), set(self.SEED_TS_UNIT))
        # duration 类型全集与 seed.ts metricKind 一致（既有约定的再确认）
        self.assertEqual(DURATION_TYPE_IDS, frozenset({'sleep', 'breastfeed'}))

    def test_side_values(self):
        self.assertEqual(APP_SIDE_VALUES, frozenset({'left', 'right', 'both'}))


class TestDetailKeyAndEnumAlignment(unittest.TestCase):
    """detail 键名/枚举取值对齐 App 期望（src/db/seed.ts + recordSchema.ts）。"""

    def setUp(self):
        self.mig = Migrator(TZ8)

    def test_solid_uses_food_name(self):
        rec = self.mig._h_solid('辅食（恩恩）', 2,
                                {'时间': '2025-06-16 12:00:00', '名称': '鸡蛋羹'},
                                epoch_ms(2025, 6, 16, 12, 0))
        self.assertEqual(json.loads(rec['detail']), {'foodName': '鸡蛋羹'})

    def test_medication_uses_drug_name(self):
        rec = _named_handler('medication', 'drugName')(
            self.mig, '用药（恩恩）', 2,
            {'时间': '2025-06-16 09:00:00', '名称': '布洛芬'},
            epoch_ms(2025, 6, 16, 9, 0))
        self.assertEqual(json.loads(rec['detail']), {'drugName': '布洛芬'})

    def test_vaccine_uses_vaccine_name(self):
        rec = _named_handler('vaccine', 'vaccineName')(
            self.mig, '疫苗（恩恩）', 2,
            {'时间': '2025-06-16 09:00:00', '名称': '乙肝疫苗'},
            epoch_ms(2025, 6, 16, 9, 0))
        self.assertEqual(json.loads(rec['detail']), {'vaccineName': '乙肝疫苗'})

    def test_stool_amount_ratio_mapped_to_pill_options(self):
        for source, mapped in (('量少', '少'), ('量中等', '中'), ('量多', '多')):
            mig = Migrator(TZ8)
            rec = mig._h_stool('大便（恩恩）', 2,
                               {'时间': '2025-06-16 09:30:00', '描述': source},
                               epoch_ms(2025, 6, 16, 9, 30))
            self.assertEqual(json.loads(rec['detail'])['amountRatio'], mapped)
            self.assertTrue(any(w['category'] == 'amount_ratio_mapped'
                                for w in mig.warnings))

    def test_stool_pill_value_passes_through_without_warning(self):
        rec = self.mig._h_stool('大便（恩恩）', 2,
                                {'时间': '2025-06-16 09:30:00', '描述': '少'},
                                epoch_ms(2025, 6, 16, 9, 30))
        self.assertEqual(json.loads(rec['detail'])['amountRatio'], '少')
        self.assertFalse(any(w['category'] == 'amount_ratio_mapped'
                             for w in self.mig.warnings))

    def test_diaper_consistency_note_goes_to_diaper_kind(self):
        rec = self.mig._h_diaper('换尿布（恩恩）', 2,
                                 {'时间': '2025-06-16 09:30:00', '备注': '膏'},
                                 epoch_ms(2025, 6, 16, 9, 30))
        self.assertEqual(json.loads(rec['detail']), {'diaperKind': '膏'})
        self.assertTrue(any(w['category'] == 'note_as_diaper_kind'
                            for w in self.mig.warnings))

    def test_custom_value_maps_to_dosage_for_supplements(self):
        rec = self.mig._h_custom('自定义项目（恩恩）', 2,
                                 {'开始时间': '2025-06-16 08:00:00',
                                  '活动名称': 'AD', '名称或数值': '1粒'},
                                 epoch_ms(2025, 6, 16, 8, 0))
        self.assertEqual(rec['typeId'], 'vitamin_ad')
        self.assertEqual(json.loads(rec['detail']), {'dosage': '1粒'})

    def test_custom_value_dropped_for_type_without_target_key(self):
        rec = self.mig._h_custom('自定义项目（恩恩）', 2,
                                 {'开始时间': '2025-06-16 08:00:00',
                                  '活动名称': '洗澡', '名称或数值': '清水'},
                                 epoch_ms(2025, 6, 16, 8, 0))
        self.assertEqual(rec['typeId'], 'bath')
        self.assertIsNone(rec['detail'])
        self.assertTrue(any(w['category'] == 'custom_value_dropped'
                            for w in self.mig.warnings))


class TestUnitAndSideAlignment(unittest.TestCase):
    """unit / side 对齐 App 期望。"""

    def setUp(self):
        self.mig = Migrator(TZ8)

    def test_bare_number_volume_gets_canonical_unit(self):
        # App 录入行为（app/record/[typeId].tsx）：amount 非空就写 type.unit
        rec = self.mig._h_water('喝水（恩恩）', 2,
                                {'时间': '2025-06-16 10:00:00', '量': '30'},
                                epoch_ms(2025, 6, 16, 10, 0))
        self.assertEqual(rec['amount'], 30.0)
        self.assertEqual(rec['unit'], 'ml')
        self.assertTrue(any(w['category'] == 'unit_defaulted'
                            for w in self.mig.warnings))

    def test_empty_volume_keeps_unit_null_like_the_app(self):
        # amount 为空 → unit=null（App 只在 amount 非空时写 type.unit）
        rec = self.mig._h_water('喝水（恩恩）', 2,
                                {'时间': '2025-06-16 10:00:00', '量': ''},
                                epoch_ms(2025, 6, 16, 10, 0))
        self.assertIsNone(rec['amount'])
        self.assertIsNone(rec['unit'])
        self.assertFalse(any(w['category'] == 'unit_defaulted'
                             for w in self.mig.warnings))

    def test_side_values_are_english_keys(self):
        rec = self.mig._h_breast('母乳（恩恩）', 2,
                                 {'开始时间': '2025-06-16 02:45:00',
                                  '量': '4分钟', '选项': '两侧'},
                                 epoch_ms(2025, 6, 16, 2, 45))
        self.assertEqual(rec['side'], 'both')


class TestEndedAtOverwriteWarningList(unittest.TestCase):
    """非时长记录源带「结束时间」→ 覆写为 startedAt，且报告 §8.1 逐条告警。"""

    def setUp(self):
        self.mig = Migrator(TZ8)

    def test_bottle_overwrite_is_recorded_with_source_end(self):
        self.mig._row_ctx = ('母乳（恩恩）', 53)
        start = epoch_ms(2026, 3, 23, 0, 20)
        rec = self.mig._h_breast('母乳（恩恩）', 53,
                                 {'开始时间': '2026-03-23 00:20:00',
                                  '结束时间': '2026-03-23 00:24:00',
                                  '量': '', '选项': '瓶喂'}, start)
        self.assertEqual(rec['typeId'], 'breastmilk_bottle')
        self.assertEqual(rec['endedAt'], start)
        (ov,) = self.mig.overwrites
        self.assertEqual(ov['typeId'], 'breastmilk_bottle')
        self.assertEqual(ov['startedAt'], start)
        self.assertEqual(ov['sourceEndedAt'], epoch_ms(2026, 3, 23, 0, 24))
        self.assertEqual(ov['sheet'], '母乳（恩恩）')
        self.assertEqual(ov['row'], 53)

    def test_same_time_end_is_not_an_overwrite(self):
        self.mig._row_ctx = ('自定义项目（恩恩）', 17)
        start = epoch_ms(2026, 3, 5, 19, 10)
        self.mig._h_custom('自定义项目（恩恩）', 17,
                           {'开始时间': '2026-03-05 19:10:00',
                            '结束时间': '2026-03-05 19:10:00',
                            '活动名称': '果泥'}, start)
        self.assertEqual(self.mig.overwrites, [])

    def test_report_section_lists_overwritten_records(self):
        self.mig._row_ctx = ('母乳（恩恩）', 53)
        rec = self.mig._h_breast('母乳（恩恩）', 53,
                                 {'开始时间': '2026-03-23 00:20:00',
                                  '结束时间': '2026-03-23 00:24:00',
                                  '量': '', '选项': '瓶喂'},
                                 epoch_ms(2026, 3, 23, 0, 20))
        self.mig.records.append(rec)
        rec['_seq'] = 1
        backup = build_backup('2026-11-18T00:00:00+00:00', '1.0.0',
                              epoch_ms(2026, 11, 18, 8, 0), self.mig, '恩恩')
        report = build_report('x.xlsx', 'hash', '+08:00', 'now', self.mig, backup)
        self.assertIn('## 8. 契约对齐告警', report)
        self.assertIn('### 8.1 源「结束时间」被覆写为 startedAt 的非时长记录（共 1 条）',
                      report)
        self.assertIn('mig-000001 (breastmilk_bottle) 母乳（恩恩） 第53行', report)
        self.assertIn('源结束时间=2026-03-23 00:24:00', report)
        self.assertIn('覆写为 endedAt=startedAt=2026-03-23 00:20:00', report)

    def test_report_section_lists_stated_minutes_drops(self):
        rec = self.mig._h_sleep('睡眠（恩恩）', 2,
                                {'开始时间': '2025-06-15 21:30:00',
                                 '结束时间': '2025-06-16 07:00:00',
                                 '时长': '10小时30分钟'},
                                epoch_ms(2025, 6, 15, 21, 30))
        self.mig.records.append(rec)
        rec['_seq'] = 1
        backup = build_backup('2026-11-18T00:00:00+00:00', '1.0.0',
                              epoch_ms(2026, 11, 18, 8, 0), self.mig, '恩恩')
        report = build_report('x.xlsx', 'hash', '+08:00', 'now', self.mig, backup)
        self.assertIn('### 8.2 detail 键移除：statedMinutes', report)
        self.assertIn('- sleep: 1 条记录的 detail.statedMinutes 已移除', report)


class TestAssertOutputSchema(unittest.TestCase):
    """assert_output_schema：键集合 ⊆ inputSchema、枚举值 ∈ 选项、unit/side 合法。"""

    @staticmethod
    def _rec(**overrides):
        rec = {
            'id': 'mig-000001', 'typeId': 'formula',
            'startedAt': 1000, 'endedAt': 1000,
            'amount': None, 'unit': None, 'count': None, 'side': None,
            'detail': None, 'note': '',
        }
        rec.update(overrides)
        return rec

    def test_valid_mixed_records_pass(self):
        records = [
            self._rec(typeId='formula', amount=70.0, unit='ml'),
            self._rec(id='mig-000002', typeId='solid',
                      detail=json.dumps({'foodName': '鸡蛋羹'}, ensure_ascii=False)),
            self._rec(id='mig-000003', typeId='stool', amount=None, unit=None,
                      detail=json.dumps({'amountRatio': '少', 'consistency': '膏'},
                                        ensure_ascii=False)),
            self._rec(id='mig-000004', typeId='breastfeed', amount=None, unit=None,
                      side='left', endedAt=61000,
                      detail=json.dumps({'leftMinutes': 3}, ensure_ascii=False)),
            self._rec(id='mig-000005', typeId='diaper', amount=None, unit=None,
                      detail=json.dumps({'diaperKind': '干'}, ensure_ascii=False)),
            self._rec(id='mig-000006', typeId='custom_zhaoxiang',
                      amount=None, unit=None, detail=None),
        ]
        assert_output_schema(records)  # 不抛即通过

    def test_extra_key_is_rejected(self):
        rec = self._rec(typeId='sleep', amount=None, unit=None,
                        detail=json.dumps({'statedMinutes': 630}))
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_out_of_set_enum_value_is_rejected(self):
        rec = self._rec(typeId='stool', amount=None, unit=None,
                        detail=json.dumps({'amountRatio': '量多'}, ensure_ascii=False))
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_wrong_unit_is_rejected(self):
        rec = self._rec(typeId='water', amount=30.0, unit='mL')
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_amount_without_canonical_unit_is_rejected(self):
        rec = self._rec(typeId='formula', amount=70.0, unit=None)
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_bad_side_is_rejected(self):
        rec = self._rec(typeId='breastfeed', amount=None, unit=None,
                        side='左侧', endedAt=61000)
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_malformed_detail_json_is_rejected(self):
        rec = self._rec(detail='{"foodName": ')
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    # ↓↓ 复盘 B1 补充的三条负例（类型错 / 键集合越界变体 / 枚举越界变体）——
    #    「detail 传 dict 而非 str」正是「真空校验」缺陷的镜像场景：校验器
    #    曾按 dict 检查已是字符串的 detail 导致 isinstance 恒 False、0 命中
    #    假象；反向（dict 顶替 str）同样必须被拒，且按契约抛 ValueError。

    def test_detail_dict_instead_of_string_is_rejected(self):
        # 类型错：detail 必须是 JSON 字符串或 null（App 侧 isStrOrNull），dict 绝不静默通过
        rec = self._rec(typeId='solid', amount=None, unit=None,
                        detail={'foodName': '鸡蛋羹'})
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_sleep_with_food_name_key_is_rejected(self):
        # 键集合越界：sleep 的 inputSchema 为 null（无任何额外键），加 foodName 即越界
        rec = self._rec(typeId='sleep', amount=None, unit=None,
                        detail=json.dumps({'foodName': '不该出现'}, ensure_ascii=False))
        with self.assertRaises(ValueError):
            assert_output_schema([rec])

    def test_amount_ratio_duo_out_of_enum_is_rejected(self):
        # 枚举越界：amountRatio 胶囊选项只有 少/中/多（recordSchema.ts）
        rec = self._rec(typeId='stool', amount=None, unit=None,
                        detail=json.dumps({'amountRatio': '很多'}, ensure_ascii=False))
        with self.assertRaises(ValueError):
            assert_output_schema([rec])


class TestMetaGuardAssertFunctionsHaveNegativeTests(unittest.TestCase):
    """元守卫（复盘 B3）：防止「真空校验」再发生。

    断言迁移脚本里每个 `def assert_*` / `def validate*` 校验函数，在本测试
    文件里都能找到**调用它**的测试（负例）。若未来新加了一个校验函数却没人
    为它写负例测试 → 本守卫失败并列出函数名。

    局限（如实声明）：本守卫只证明「有测试调用了它」（AST 级函数名检查），
    不能证明那条测试真的是负例（断言抛错）——写测试的人仍须保证每个校验
    函数至少有一条 assertRaises 负例；本守卫防的是「加了校验、连引用都没有」
    的真空状态。
    """

    def test_every_assert_or_validate_function_is_referenced_by_tests(self):
        mod_source = (Path(__file__).resolve().parent / 'migrate_babylife_xlsx.py').read_text(encoding='utf-8')
        defined = re.findall(r'^def ((?:assert_|validate)\w+)\(', mod_source, re.M)
        self.assertTrue(
            defined,
            '迁移脚本里应能找到 assert_*/validate* 校验函数（找不到说明检查模式失效）')
        test_source = Path(__file__).resolve().read_text(encoding='utf-8')
        called = set()
        for node in ast.walk(ast.parse(test_source)):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                called.add(node.func.id)
        missing = [name for name in defined if name not in called]
        self.assertEqual(
            missing, [],
            '以下校验函数在测试文件里没有任何调用（缺负例测试）：%s' % missing)


if __name__ == '__main__':
    unittest.main(verbosity=2)
