// Verdict computation. Pure function of a normalized product.
// Rule priority (first match wins):
//   1. any RED additive                                   -> «Лучше избегать»       (red)
//   2. NOVA 4 or Nutri-Score E                            -> «Ультра-переработанный» (orange)
//   3. Nutri-Score D, or >= 2 YELLOW additives,
//      or sugars > 22.5 g/100g                            -> «Так себе»             (yellow)
//   4. Nutri-Score A/B and NOVA <= 2                      -> «Отличный выбор»       (green)
//   5. everything else                                    -> «Нормально» / «Мало данных» (neutral)

import { riskOf } from './additives.js';

const SUGAR_HIGH = 22.5; // g per 100 g

/**
 * @param {object} p normalized product (see api.js)
 * @returns {{label: string, colorKey: 'red'|'orange'|'yellow'|'green'|'neutral', reason: string}}
 */
export function computeVerdict(p) {
  const risks = (p.additives || []).map((code) => riskOf(code));
  const reds = risks.filter((r) => r.risk === 'red');
  const yellows = risks.filter((r) => r.risk === 'yellow');

  // 1. Red additive present
  if (reds.length) {
    const first = reds[0];
    const more = reds.length > 1 ? ` и ещё ${reds.length - 1}` : '';
    const name = first.name_ru ? ` (${first.name_ru})` : '';
    return { label: 'Лучше избегать', colorKey: 'red', reason: `Содержит ${first.code}${name}${more}` };
  }

  // 2. Ultra-processed
  if (p.nova === 4) {
    return { label: 'Ультра-переработанный', colorKey: 'orange', reason: 'Группа NOVA 4 — ультра-переработанный продукт' };
  }
  if (p.nutriscore === 'e') {
    return { label: 'Ультра-переработанный', colorKey: 'orange', reason: 'Nutri-Score E — худшая оценка питательности' };
  }

  // 3. Mediocre
  if (p.nutriscore === 'd') {
    return { label: 'Так себе', colorKey: 'yellow', reason: 'Nutri-Score D — низкая питательная ценность' };
  }
  if (yellows.length >= 2) {
    return { label: 'Так себе', colorKey: 'yellow', reason: `Добавки с осторожностью: ${yellows.map((r) => r.code).join(', ')}` };
  }
  if (p.sugars100g != null && p.sugars100g > SUGAR_HIGH) {
    return { label: 'Так себе', colorKey: 'yellow', reason: `Много сахара: ${p.sugars100g} г на 100 г` };
  }

  // 4. Great choice
  if ((p.nutriscore === 'a' || p.nutriscore === 'b') && p.nova != null && p.nova <= 2) {
    return { label: 'Отличный выбор', colorKey: 'green', reason: `Nutri-Score ${p.nutriscore.toUpperCase()}, минимальная обработка` };
  }

  // 5. Neutral / insufficient data
  if (p.nutriscore == null && p.nova == null) {
    return { label: 'Мало данных', colorKey: 'neutral', reason: 'Недостаточно данных для оценки' };
  }
  const bits = [];
  if (p.nutriscore) bits.push(`Nutri-Score ${p.nutriscore.toUpperCase()}`);
  if (p.nova) bits.push(`NOVA ${p.nova}`);
  bits.push('опасных добавок не найдено');
  return { label: 'Нормально', colorKey: 'neutral', reason: bits.join(', ') };
}
