export type MovementType = 'STOCK_IN' | 'TRANSFER_OUT' | 'RECEIVE_BACK' | 'ADJUSTMENT' | 'ITEM_EDIT';
/** Movement types entered on the Transfer / Receive / Adjust > Count screens. */
export type EditorType = Exclude<MovementType, 'ITEM_EDIT'>;

export type ChangeField = 'code' | 'color' | 'description' | 'cost_price' | 'selling_price';
/** What an ITEM_EDIT changed: old and new value per field. */
export type ItemChanges = Partial<Record<ChangeField, { old: string | number; new: string | number }>>;

export interface Item {
  id: string;
  code: string;
  color: string;
  description: string;
  cost_price: number;
  selling_price: number;
  qty_on_hand: number;
  created_at: string;
  updated_at: string;
}

export interface Shop {
  id: string;
  name: string;
  active: boolean;
  created_at: string;
}

export interface MovementListRow {
  id: string;
  number: number;
  type: MovementType;
  shop_id: string | null;
  shop_name: string | null;
  date: string;
  note: string;
  line_count: number;
  total_qty: number;
  total_cost: number;
  total_selling: number;
  voided_at: string | null;
  created_at: string;
  changes: ItemChanges | null;
  /** ITEM_EDIT only: the item's current name */
  item_label: string | null;
}

export interface MovementLine {
  id: string;
  item_id: string;
  quantity: number;
  counted_qty: number | null;
  qty_before: number;
  qty_after: number;
  cost_price: number;
  selling_price: number;
  items: (Pick<Item, 'code' | 'color'> & { description?: string }) | null;
}

export interface MovementDetail {
  id: string;
  number: number;
  type: MovementType;
  shop_id: string | null;
  date: string;
  note: string;
  line_count: number;
  total_qty: number;
  total_cost: number;
  total_selling: number;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  changes: ItemChanges | null;
  shops: { name: string } | null;
  movement_lines: MovementLine[];
}

export interface ItemMovementRow {
  movement_id: string;
  number: number;
  type: MovementType;
  shop_name: string | null;
  date: string;
  note: string;
  voided_at: string | null;
  quantity: number;
  counted_qty: number | null;
  qty_before: number;
  qty_after: number;
  cost_price: number;
  selling_price: number;
  created_at: string;
  changes: ItemChanges | null;
}

export interface StockTotals {
  item_count: number;
  total_pieces: number;
  total_cost: number;
  total_selling: number;
}

export interface FilterOptions {
  colors: string[];
}

export type ItemSort = 'code' | 'qty_desc' | 'qty_asc' | 'updated';

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  STOCK_IN: 'Stock in',
  TRANSFER_OUT: 'Transfer out',
  RECEIVE_BACK: 'Received back',
  ADJUSTMENT: 'Adjustment',
  ITEM_EDIT: 'Item edited',
};
