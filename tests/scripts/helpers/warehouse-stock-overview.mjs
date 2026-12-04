import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  WarehouseStockOverviewService,
} = require("../../../backend/dist/src/warehouse/stock/stock-overview.service.js");
export async function verifyStockOverview(
  { prisma, stock, actor, namespace },
  t,
) {
  const overview = new WarehouseStockOverviewService(prisma);
  const warehouse = await prisma.warehouse.create({
    data: { name: namespace + " overview" },
  });
  const other = await prisma.warehouse.create({
    data: { name: namespace + " other" },
  });
  const item = await prisma.warehouseItem.create({
    data: {
      article: namespace + "-6204%_\\",
      name: "Подшипник 6204 ZZ",
      unit: "шт",
    },
  });
  const zero = await prisma.warehouseItem.create({
    data: { article: namespace + "-zero", name: "Нулевой", unit: "м" },
  });
  const missing = await prisma.warehouseItem.create({
    data: { article: namespace + "-absent", name: "Без баланса", unit: "м" },
  });
  const places = [];
  for (const [i, qty] of ["10.001", "5.002", "2.003", "1.004", "0"].entries()) {
    const location = await prisma.warehouseStorageLocation.create({
      data: { warehouseId: warehouse.id, name: "Место " + i },
    });
    const balance = await prisma.warehouseBalance.create({
      data: { itemId: item.id, storageLocationId: location.id, quantity: qty },
    });
    places.push({ location, balance });
  }
  const foreign = await prisma.warehouseStorageLocation.create({
    data: { warehouseId: other.id, name: "Другое место" },
  });
  await prisma.warehouseBalance.create({
    data: { itemId: item.id, storageLocationId: foreign.id, quantity: "15" },
  });
  await prisma.warehouseBalance.create({
    data: {
      itemId: zero.id,
      storageLocationId: places[0].location.id,
      quantity: "0",
    },
  });
  const wid = String(warehouse.id),
    oid = String(other.id),
    iid = String(item.id);
  await t.test(
    "search crosses items and locations with positive balances",
    async () => {
      for (const search of ["ПОДШИП", "%_\\"]) {
        const locations = await overview.listStockLocations({
          warehouseId: wid,
          search,
        });
        assert.equal(locations.total, 4);
        assert.deepEqual(
          locations.items.map(({ id }) => id),
          places.slice(0, 4).map(({ location }) => String(location.id)),
        );
      }
      const stockAtLocation = await overview.list({ search: "ДРУГОЕ МЕСТО" });
      assert.deepEqual(
        stockAtLocation.items.map(({ id }) => id),
        [`${iid}:${oid}`],
      );
      const stockAtOwnLocation = await overview.list({
        warehouseId: wid,
        search: "Место 0",
        quantityState: "ALL",
      });
      assert.deepEqual(
        stockAtOwnLocation.items.map(({ id, quantity }) => [id, quantity]),
        [
          [`${iid}:${wid}`, "18.01"],
          [`${zero.id}:${wid}`, "0"],
        ],
      );
      const zeroAtLocation = await overview.list({
        warehouseId: wid,
        search: "Место 0",
        quantityState: "ZERO",
      });
      assert.deepEqual(
        zeroAtLocation.items.map(({ id }) => id),
        [`${zero.id}:${wid}`],
      );
      assert.equal(
        (
          await overview.list({
            warehouseId: wid,
            search: "Место 4",
            quantityState: "ALL",
          })
        ).total,
        1,
      );
      assert.equal(
        (await overview.list({ warehouseId: wid, search: "Место 4" })).total,
        0,
      );
    },
  );
  await t.test(
    "shelf search accepts Cyrillic and Latin lookalikes",
    async () => {
      const shelf = await prisma.warehouseStorageLocation.create({
        data: { warehouseId: warehouse.id, name: "А-02" },
      });
      await prisma.warehouseBalance.create({
        data: { itemId: item.id, storageLocationId: shelf.id, quantity: "1" },
      });
      try {
        for (const search of ["a-02", "а-02"]) {
          const stock = await overview.list({ warehouseId: wid, search });
          assert.deepEqual(
            stock.items.map(({ id }) => id),
            [`${iid}:${wid}`],
          );
          const locations = await overview.listStockLocations({
            warehouseId: wid,
            search,
          });
          assert.deepEqual(
            locations.items.map(({ id }) => id),
            [String(shelf.id)],
          );
        }
      } finally {
        await prisma.warehouseBalance.deleteMany({
          where: { storageLocationId: shelf.id },
        });
        await prisma.warehouseStorageLocation.delete({
          where: { id: shelf.id },
        });
      }
    },
  );
  await t.test(
    "location overview puts assembly first and pages balances by location",
    async () => {
      const assembly = await prisma.warehouseStorageLocation.create({
        data: {
          warehouseId: warehouse.id,
          name: "Ячейка сборки",
          purpose: "ASSEMBLY",
        },
      });
      const empty = await prisma.warehouseStorageLocation.create({
        data: { warehouseId: warehouse.id, name: "А пустое место" },
      });
      const first = await overview.listStockLocations({
        warehouseId: wid,
        limit: "1",
      });
      assert.equal(first.total, places.length + 2);
      assert.equal(first.items[0].id, String(assembly.id));
      assert.equal(first.items[0].itemsCount, 0);
      const next = await overview.listStockLocations({
        warehouseId: wid,
        limit: "1",
        page: "2",
      });
      assert.equal(next.items[0].id, String(places[0].location.id));
      assert.equal(next.items[0].itemsCount, 1);
      const last = await overview.listStockLocations({
        warehouseId: wid,
        limit: "1",
        page: String(first.total),
      });
      assert.equal(last.items[0].id, String(places[4].location.id));
      const beforeLast = await overview.listStockLocations({
        warehouseId: wid,
        limit: "1",
        page: String(first.total - 1),
      });
      assert.equal(beforeLast.items[0].id, String(empty.id));
      const filtered = await overview.listStockLocations({
        warehouseId: String(other.id),
        search: "ДРУГОЕ",
      });
      assert.deepEqual(
        filtered.items.map((row) => row.id),
        [String(foreign.id)],
      );
      const contents = await overview.readStockLocation(
        String(places[0].location.id),
        {},
      );
      assert.equal(contents.total, 1);
      assert.equal(contents.items[0].quantity, "10.001");
      assert.equal(contents.items[0].freeQuantity, "10.001");
      assert.deepEqual(
        (await overview.readStockLocation(String(assembly.id), {})).items,
        [],
      );
    },
  );
  await t.test(
    "empty pages preserve total and tied sorts paginate without gaps",
    async () => {
      for (const filter of [
        { search: namespace },
        { warehouseId: wid, quantityState: "ALL" },
      ]) {
        for (const sortBy of ["article", "name", "warehouse", "quantity"]) {
          for (const sortOrder of ["asc", "desc"]) {
            const query = { ...filter, sortBy, sortOrder, limit: "1" };
            const all = await overview.list({ ...query, limit: "100" });
            const pages = [];
            for (const page of ["1", "2"])
              pages.push(await overview.list({ ...query, page }));
            assert.deepEqual(
              pages.flatMap((p) => p.items.map((r) => r.id)),
              all.items.map((r) => r.id),
            );
            assert.ok(pages.every((p) => p.total === all.total));
            const beyond = await overview.list({ ...query, page: "3" });
            assert.equal(beyond.total, 2);
            assert.deepEqual(beyond.items, []);
          }
        }
      }
      const empty = await overview.list({
        search: "absent impossible",
        page: "3",
      });
      assert.equal(empty.total, 0);
      assert.deepEqual(empty.items, []);
    },
  );
  await t.test(
    "aggregates across places, separates warehouses, paginates groups and bounds previews",
    async () => {
      const result = await overview.list({ search: namespace });
      assert.equal(result.total, 2);
      assert.deepEqual(
        result.items.map((r) => r.warehouse.id).sort(),
        [wid, oid].sort(),
      );
      const own = result.items.find((r) => r.warehouse.id === wid);
      assert.equal(own.quantity, "18.01");
      assert.equal(own.locationsCount, 4);
      assert.equal(own.locationsPreview.length, 3);
      assert.equal(own.item.photo, null);
      const p = await overview.list({
        search: namespace,
        limit: "1",
        page: "2",
      });
      assert.equal(p.total, 2);
      assert.equal(p.items.length, 1);
      assert.notEqual(
        p.items[0].id,
        (await overview.list({ search: namespace, limit: "1" })).items[0].id,
      );
    },
  );
  await t.test(
    "search is partial, case insensitive and literal; filters select groups without truncating totals",
    async () => {
      assert.equal(
        (await overview.list({ warehouseId: wid, search: "ПОДШИП" })).total,
        1,
      );
      assert.equal(
        (await overview.list({ warehouseId: wid, search: "%_\\" })).total,
        1,
      );
      assert.equal(
        (
          await overview.list({
            warehouseId: wid,
            locationId: String(places[0].location.id),
          })
        ).items[0].quantity,
        "18.01",
      );
      assert.equal(
        (
          await overview.list({
            warehouseId: wid,
            locationId: String(foreign.id),
          })
        ).total,
        0,
      );
      assert.equal(
        (
          await overview.list({
            warehouseId: wid,
            locationId: String(places[4].location.id),
          })
        ).total,
        0,
      );
      const rows = await overview.list({
        warehouseId: wid,
        quantityState: "ALL",
      });
      assert.equal(rows.total, 2);
      assert.ok(rows.items.every((r) => r.item.id !== String(missing.id)));
      const zeros = await overview.list({
        warehouseId: wid,
        quantityState: "ZERO",
      });
      assert.equal(zeros.total, 1);
      assert.equal(zeros.items[0].item.id, String(zero.id));
      assert.equal(zeros.items[0].locationsCount, 0);
      assert.equal(
        (
          await overview.list({
            warehouseId: wid,
            sortBy: "quantity",
            sortOrder: "desc",
            quantityState: "ALL",
          })
        ).items[0].item.id,
        iid,
      );
      for (const sortBy of ["article", "name", "warehouse"])
        assert.equal(
          (await overview.list({ warehouseId: wid, sortBy, sortOrder: "desc" }))
            .total,
          1,
        );
      assert.equal(
        (await overview.list({ search: "absent impossible" })).items.length,
        0,
      );
    },
  );
  await t.test(
    "distribution physical totals and references survive inactive entries; movement refreshes groups",
    async () => {
      const detail = await overview.distribution(iid, wid);
      assert.equal(detail.totalQuantity, "18.01");
      assert.equal(detail.locations.length, 5);
      await prisma.warehouseStorageLocation.update({
        where: { id: places[0].location.id },
        data: { isActive: false },
      });
      assert.equal(
        (await overview.list({ warehouseId: wid })).items[0].quantity,
        "18.01",
      );
      await assert.rejects(
        overview.distribution("9223372036854775807", wid),
        (e) => e.status === 404,
      );
      assert.throws(
        () => overview.distribution(iid, "0"),
        (e) => e.status === 400,
      );
      const before = (await overview.distribution(iid, oid)).totalQuantity;
      await prisma.$transaction((tx) =>
        stock.moveStock(
          { tx, actorUserId: actor.id },
          iid,
          String(places[1].location.id),
          String(foreign.id),
          "1",
        ),
      );
      assert.equal(
        (await overview.distribution(iid, wid)).totalQuantity,
        "17.01",
      );
      assert.equal(
        (await overview.distribution(iid, oid)).totalQuantity,
        String(Number(before) + 1),
      );
    },
  );
  await t.test(
    "assembly stock contributes to physical totals but is never free",
    async () => {
      const assembly = await prisma.warehouseStorageLocation.findFirstOrThrow({
        where: { warehouseId: warehouse.id, purpose: "ASSEMBLY" },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('esoft.assembly_operation', 'on', true)`;
        await tx.warehouseBalance.create({
          data: {
            itemId: item.id,
            storageLocationId: assembly.id,
            quantity: "4",
          },
        });
      });
      const distribution = await overview.distribution(iid, wid);
      assert.equal(distribution.totalQuantity, "21.01");
      assert.equal(distribution.freeQuantity, "17.01");
      assert.equal(
        distribution.locations.find(
          ({ location }) => location.id === String(assembly.id),
        ).freeQuantity,
        "0",
      );
      const byItem = await overview.list({ warehouseId: wid, search: "6204" });
      assert.equal(byItem.items[0].freeQuantity, "17.01");
      const byLocation = await overview.readStockLocation(
        String(assembly.id),
        {},
      );
      assert.equal(byLocation.items[0].quantity, "4");
      assert.equal(byLocation.items[0].freeQuantity, "0");
    },
  );
}
