import 'server-only';
import { fetchAllData } from '@/lib/supabase/paging';
import type Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '@/lib/supabase/database.types';
import { loadCosting, today } from '@/lib/costing/context';
import { computeWeekData, type WeekData } from '@/lib/pnl/week';
import { readWeekData } from '@/lib/pnl/read';
import { recentWeeks } from '@/lib/pnl/freeze';
import { addDays, costMenuItem, costRecipe, ISSUE_TEXT, type RecipeCost } from '@/core/costing';
import { categoryLabel } from '@/core/categories';
import { ingredientPrices } from '@/core/display';
import { parseAmount } from '@/core/decimal';
import { keyOf } from '@/core/matching';
import type { Dimension } from '@/core/units';

// Read-only tools for the advisor. Every tool runs with the signed-in user's client
// (row-level security) and is scoped by the server to their organization. Tools never write.

export type ToolCtx = { supabase: SupabaseClient<Database>; orgId: string; weekStartsOn: number; timeZone?: string | null };

export const TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_weekly_pnl', strict: true,
    description: 'Weekly food-cost P&L: net sales, food purchases (approved invoices and receipts) and what was bought but is not food cost, actual and theoretical food cost %, top items, unmatched sales. Finished weeks are frozen snapshots.',
    input_schema: { type: 'object', additionalProperties: false, properties: { weeks: { type: 'integer', description: 'How many recent weeks (1-12).' } }, required: ['weeks'] },
  },
  {
    name: 'get_menu_margins', strict: true,
    description: 'Every menu item with sell price, plate cost at today’s prices, margin and food cost %, and whether the cost is complete.',
    input_schema: { type: 'object', additionalProperties: false, properties: {}, required: [] },
  },
  {
    name: 'get_price_changes', strict: true,
    description: 'Ingredients whose price changed between a past date and today, from approved invoices.',
    input_schema: { type: 'object', additionalProperties: false, properties: { days: { type: 'integer', description: 'Compare today with this many days ago (7-365).' } }, required: ['days'] },
  },
  {
    name: 'get_spending', strict: true,
    description: 'Monthly spending from approved invoices with totals by category and supplier.',
    input_schema: { type: 'object', additionalProperties: false, properties: { months: { type: 'integer', description: 'How many recent months (1-12).' } }, required: ['months'] },
  },
  {
    name: 'get_recipe_cost', strict: true,
    description: 'Cost breakdown of one recipe by name at today’s prices, with anything that can’t be costed.',
    input_schema: { type: 'object', additionalProperties: false, properties: { name: { type: 'string', description: 'Recipe name (or part of it).' } }, required: ['name'] },
  },
];

const money = (v: unknown) => { const d = parseAmount(v as string); return d ? d.toFixed(2) : null; };
const pct = (v: unknown) => { const d = parseAmount(v as string); return d ? `${d.toFixed(1)}%` : null; };

async function weekRead(t: ToolCtx, weekStart: string): Promise<{ data: WeekData; frozen: boolean }> {
  const { data: snap } = await t.supabase.from('pnl_weeks').select('data').eq('org_id', t.orgId).eq('location_key', 'all').eq('week_start', weekStart).maybeSingle();
  if (snap) return { data: readWeekData(snap.data), frozen: true };
  return { data: await computeWeekData(t.supabase, t.orgId, weekStart, null), frozen: false };
}

export async function runTool(name: string, rawInput: unknown, t: ToolCtx): Promise<unknown> {
  switch (name) {
    case 'get_weekly_pnl': {
      const { weeks } = z.object({ weeks: z.number().int() }).parse(rawInput);
      const list = recentWeeks(Math.min(12, Math.max(1, weeks)), t.weekStartsOn, t.timeZone);
      const out = [];
      for (const w of list) {
        const { data: d, frozen } = await weekRead(t, w);
        out.push({
          week: `${d.weekStart} to ${d.weekEnd}`, status: frozen ? 'frozen' : 'live (week not finished or no sales yet)',
          net_sales: money(d.netSales),
          ...(d.foodSales !== undefined ? { food_sales: money(d.foodSales), bar_sales: money(d.alcoholSales ?? '0'), gift_cards_and_other_not_sales: money(d.notSales ?? '0') } : {}),
          food_purchases: money(d.purchases),
          ...(d.notInFoodCost ? {
            not_in_food_cost: {
              equipment_cleaning_packaging_other: money(d.notInFoodCost.nonFood), alcohol: money(d.notInFoodCost.alcohol),
              tax_and_fees: money(parseAmount(d.notInFoodCost.taxAndFees)!.plus(parseAmount(d.notInFoodCost.unitemized)!).toFixed()),
              total_billed: money(d.notInFoodCost.billed),
            },
          } : { purchases_note: 'This frozen week counted whole invoice totals as purchases (calculated before non-food items were separated).' }),
          actual_food_cost: pct(d.actualPct), theoretical_food_cost: pct(d.theoreticalPct),
          sales_rows: d.salesRowCount, approved_invoices: d.invoiceCount,
          top_items: d.items.slice(0, 5).map((i) => ({ item: i.name, qty: i.quantity, net_sales: money(i.netSales), total_cost: money(i.totalCost), cost_complete: i.complete })),
          unmatched_sales: d.unmatched.slice(0, 5).map((u) => ({ item: u.itemName, net_sales: money(u.netSales) })),
          items_with_incomplete_cost: d.incomplete,
        });
      }
      return { weeks: out, note: 'Actual = food purchases ÷ food sales. Food purchases are food and non-alcoholic beverage lines only (equipment, cleaning, packaging, alcohol, tax and fees are not food cost); food sales exclude bar sales, gift cards and merchandise. Theoretical = recipe cost of food items sold + ongoing food usage ÷ food sales, at that week’s prices.' };
    }
    case 'get_menu_margins': {
      const c = await loadCosting(t.supabase, t.orgId, today());
      const memo = new Map<string, RecipeCost>();
      return {
        prices_as_of: today(),
        items: [...c.menu.values()].map((m) => {
          const mc = costMenuItem(m, c.ctx, memo);
          return { item: m.name, price: m.price?.toFixed(2) ?? null, plate_cost: mc.cost?.toFixed(2) ?? null, margin: mc.margin?.toFixed(2) ?? null,
            food_cost: mc.foodCostPct ? `${mc.foodCostPct.toFixed(1)}%` : null, cost_complete: mc.complete,
            missing: mc.complete ? [] : [...new Set(mc.issues.map(ISSUE_TEXT))].slice(0, 3) };
        }),
      };
    }
    case 'get_price_changes': {
      const { days } = z.object({ days: z.number().int() }).parse(rawInput);
      const d = Math.min(365, Math.max(7, days));
      const since = addDays(today(), -d);
      const [{ data: rows }, { data: ings }] = await Promise.all([
        t.supabase.rpc('price_changes_since', { p_org: t.orgId, p_since: since }),
        fetchAllData((a, b) => t.supabase.from('ingredients').select('id, name, dimension').eq('org_id', t.orgId).order('id').range(a, b)),
      ]);
      const ingMap = new Map((ings ?? []).map((i) => [i.id, i]));
      const changes = [];
      for (const p of rows ?? []) {
        const ing = ingMap.get(p.ingredient_id);
        const a = parseAmount(p.previous); const b = parseAmount(p.latest);
        if (!ing || !a || !b || !a.greaterThan(0)) continue;
        const dim = ing.dimension as Dimension;
        const pctChange = b.minus(a).dividedBy(a).times(100);
        changes.push({ ingredient: ing.name, previous: `${ingredientPrices(a, dim)[0]?.text} (${p.previous_date})`, latest: `${ingredientPrices(b, dim)[0]?.text} (${p.latest_date})`,
          change: `${pctChange.greaterThan(0) ? '+' : ''}${pctChange.toFixed(1)}%`, abs: pctChange.abs(), supplier: p.supplier_name });
      }
      changes.sort((x, y) => y.abs.comparedTo(x.abs));
      return {
        purchases_since: since, note: 'Latest approved purchase vs the purchase before it.',
        changes: changes.slice(0, 25).map((c) => ({ ingredient: c.ingredient, previous: c.previous, latest: c.latest, change: c.change, supplier: c.supplier })),
      };
    }
    case 'get_spending': {
      const { months } = z.object({ months: z.number().int() }).parse(rawInput);
      const m = Math.min(12, Math.max(1, months));
      const start = new Date(); start.setUTCDate(1); start.setUTCMonth(start.getUTCMonth() - (m - 1));
      const { data } = await t.supabase.rpc('spending_by_month', { p_org: t.orgId, p_from: start.toISOString().slice(0, 10), p_to: today() });
      const byMonth = new Map<string, { total?: string; categories: Record<string, string>; suppliers: Record<string, string> }>();
      for (const r of data ?? []) {
        const k = r.month.slice(0, 7);
        const e = byMonth.get(k) ?? { categories: {}, suppliers: {} };
        if (r.group_kind === 'total') e.total = money(r.amount) ?? undefined;
        if (r.group_kind === 'category') e.categories[categoryLabel(r.group_label)] = money(r.amount) ?? '';
        if (r.group_kind === 'supplier') e.suppliers[r.group_label] = money(r.amount) ?? '';
        byMonth.set(k, e);
      }
      return { months: Object.fromEntries(byMonth), note: 'Approved invoices with an invoice date only.' };
    }
    case 'get_recipe_cost': {
      const { name } = z.object({ name: z.string().max(160) }).parse(rawInput);
      const c = await loadCosting(t.supabase, t.orgId, today());
      const key = keyOf(name);
      const recipe = [...c.ctx.recipes.values()].find((r) => keyOf(r.name) === key) ?? [...c.ctx.recipes.values()].find((r) => keyOf(r.name).includes(key));
      if (!recipe) return { error: `No recipe named “${name}”.`, recipes: [...c.ctx.recipes.values()].slice(0, 40).map((r) => r.name) };
      const rc = costRecipe(recipe.id, c.ctx);
      return {
        recipe: recipe.name, makes: `${recipe.yieldQty.toString()} ${recipe.yieldUnit}`, total_cost: rc.total.toFixed(2),
        cost_per_unit: rc.perYieldUnit.toFixed(4), complete: rc.complete,
        lines: recipe.lines.map((l) => ({
          item: l.ingredientId ? c.ctx.ingredients.get(l.ingredientId)?.name : l.subRecipeId ? c.ctx.recipes.get(l.subRecipeId)?.name : l.rawText,
          amount: l.quantity ? `${l.quantity.toString()} ${l.unit ?? ''}` : null,
          cost: rc.lines.find((x) => x.lineId === l.id)?.cost?.toFixed(4) ?? null,
        })),
        missing: [...new Set(rc.issues.map(ISSUE_TEXT))],
      };
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}
