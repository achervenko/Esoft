export function sourceDocument(document) {
  const line = document.lines[0];
  return {
    ...document,
    lines: [
      {
        row_no: line.rowNumber,
        warehouse_id: line.warehouseId,
        warehouse_name: line.warehouseName,
        item_id: line.itemId,
        item_article: line.itemArticle,
        item_name: line.itemName,
        item_unit: line.unit,
        item_type: line.itemType,
        quantity: Number(line.quantity),
        order_id: line.orderId,
        order_number: line.orderNumber,
      },
    ],
  };
}

export const summary = ({ outcome, received, processed, skipped, errors }) => [
  outcome,
  received,
  processed,
  skipped,
  errors,
];
