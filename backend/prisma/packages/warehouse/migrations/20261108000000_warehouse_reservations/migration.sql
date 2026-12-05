CREATE TABLE warehouse_reservations (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES customer_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    item_id BIGINT NOT NULL REFERENCES warehouse_items(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    quantity NUMERIC(14,3) NOT NULL CHECK (quantity >= 0),
    created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ(6) NOT NULL
);
CREATE UNIQUE INDEX uq_warehouse_reservations_order_item ON warehouse_reservations(order_id, item_id);
CREATE INDEX idx_warehouse_reservations_item ON warehouse_reservations(item_id);

CREATE TABLE warehouse_reservation_allocations (
    id UUID PRIMARY KEY,
    reservation_id UUID NOT NULL REFERENCES warehouse_reservations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    location_id BIGINT NOT NULL REFERENCES warehouse_storage_locations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    quantity NUMERIC(14,3) NOT NULL CHECK (quantity >= 0)
);
CREATE UNIQUE INDEX uq_warehouse_reservation_allocations_location ON warehouse_reservation_allocations(reservation_id, location_id);
CREATE INDEX idx_warehouse_reservation_allocations_location ON warehouse_reservation_allocations(location_id);

ALTER TABLE warehouse_receipt_lines
    ADD COLUMN order_id UUID REFERENCES customer_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX idx_warehouse_receipt_lines_order ON warehouse_receipt_lines(order_id);
ALTER TABLE warehouse_receipt_placements ADD COLUMN reservation_snapshot JSONB;

CREATE TABLE "warehouse_reservation_requests" (
  "actor_user_id" TEXT NOT NULL,
  "request_key" UUID NOT NULL,
  "request_hash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  CONSTRAINT "warehouse_reservation_requests_pkey" PRIMARY KEY ("actor_user_id", "request_key"),
  CONSTRAINT "fk_warehouse_reservation_requests_actor" FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE warehouse_invoice_snapshots (
    source_id UUID NOT NULL REFERENCES integration_sources(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    invoice_id UUID NOT NULL,
    observed_at TIMESTAMPTZ(6) NOT NULL,
    received_at TIMESTAMPTZ(6) NOT NULL,
    payload_hash VARCHAR(64) NOT NULL,
    payload JSONB NOT NULL,
    version BIGINT NOT NULL CHECK (version > 0),
    result JSONB,
    PRIMARY KEY (invoice_id)
);

CREATE TABLE warehouse_invoice_snapshot_versions (
    invoice_id UUID NOT NULL,
    version BIGINT NOT NULL CHECK (version > 0),
    detected_at TIMESTAMPTZ(6) NOT NULL,
    payload_hash VARCHAR(64) NOT NULL,
    payload JSONB NOT NULL,
    PRIMARY KEY (invoice_id, version),
    CONSTRAINT fk_invoice_snapshot_versions_snapshot
        FOREIGN KEY (invoice_id) REFERENCES warehouse_invoice_snapshots(invoice_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE FUNCTION reject_warehouse_invoice_snapshot_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Warehouse invoice snapshot history is immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER warehouse_invoice_snapshot_history_immutable
    BEFORE UPDATE OR DELETE OR TRUNCATE ON warehouse_invoice_snapshot_versions
    FOR EACH STATEMENT EXECUTE FUNCTION reject_warehouse_invoice_snapshot_history_mutation();

ALTER TABLE warehouse_issue_sheets ADD COLUMN external_id UUID, ADD COLUMN source_hash VARCHAR(64);
CREATE UNIQUE INDEX uq_warehouse_issue_sheets_external_id ON warehouse_issue_sheets (external_id);

ALTER TABLE warehouse_issue_sheet_lines
  ADD COLUMN external_order_id UUID,
  ADD COLUMN order_id UUID,
  ADD CONSTRAINT fk_issue_sheet_line_order FOREIGN KEY (order_id)
    REFERENCES customer_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TYPE warehouse_storage_purpose AS ENUM ('STANDARD', 'ASSEMBLY');
ALTER TABLE warehouse_storage_locations ADD COLUMN purpose warehouse_storage_purpose NOT NULL DEFAULT 'STANDARD';
CREATE UNIQUE INDEX uq_warehouse_storage_locations_assembly
  ON warehouse_storage_locations (warehouse_id) WHERE purpose = 'ASSEMBLY';

CREATE TABLE warehouse_issue_sheet_allocations (
  id BIGSERIAL PRIMARY KEY,
  line_id BIGINT NOT NULL REFERENCES warehouse_issue_sheet_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  item_id BIGINT NOT NULL REFERENCES warehouse_items(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  from_location_id BIGINT NOT NULL REFERENCES warehouse_storage_locations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  assembly_location_id BIGINT NOT NULL REFERENCES warehouse_storage_locations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  reservation_id UUID REFERENCES warehouse_reservations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  quantity DECIMAL(14,3) NOT NULL CHECK (quantity > 0),
  CHECK (from_location_id <> assembly_location_id)
);
CREATE INDEX warehouse_issue_sheet_allocations_line_id_idx ON warehouse_issue_sheet_allocations (line_id);
CREATE INDEX warehouse_issue_sheet_allocations_assembly_location_id_item_id_idx
  ON warehouse_issue_sheet_allocations (assembly_location_id, item_id);

CREATE TABLE warehouse_issue_sheet_operations (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  request_key UUID NOT NULL,
  request_hash VARCHAR(64) NOT NULL,
  action VARCHAR(30) NOT NULL,
  response JSONB NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (actor_user_id, request_key)
);

CREATE FUNCTION guard_warehouse_assembly_quantity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_location BIGINT;
  new_location BIGINT;
BEGIN
  IF current_setting('esoft.assembly_operation', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_TABLE_NAME = 'warehouse_balances' THEN
    IF TG_OP <> 'INSERT' THEN old_location := OLD.storage_location_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_location := NEW.storage_location_id; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_location := OLD.location_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_location := NEW.location_id; END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM warehouse_storage_locations
    WHERE id IN (old_location, new_location) AND purpose = 'ASSEMBLY'
  ) THEN
    RAISE EXCEPTION 'Assembly stock requires an issue sheet operation' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER warehouse_balances_assembly_guard
  BEFORE INSERT OR UPDATE OR DELETE ON warehouse_balances
  FOR EACH ROW EXECUTE FUNCTION guard_warehouse_assembly_quantity();
CREATE TRIGGER warehouse_reservations_assembly_guard
  BEFORE INSERT OR UPDATE OR DELETE ON warehouse_reservation_allocations
  FOR EACH ROW EXECUTE FUNCTION guard_warehouse_assembly_quantity();

CREATE FUNCTION guard_warehouse_assembly_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.purpose IS DISTINCT FROM NEW.purpose OR OLD.warehouse_id IS DISTINCT FROM NEW.warehouse_id
      OR (OLD.is_active AND NOT NEW.is_active))
    AND (OLD.purpose = 'ASSEMBLY' OR NEW.purpose = 'ASSEMBLY')
    AND EXISTS (
      SELECT 1 FROM warehouse_balances WHERE storage_location_id = OLD.id AND quantity > 0
    )
  THEN
    RAISE EXCEPTION 'Occupied assembly location cannot be reconfigured' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER warehouse_assembly_location_guard
  BEFORE UPDATE ON warehouse_storage_locations
  FOR EACH ROW EXECUTE FUNCTION guard_warehouse_assembly_location();

ALTER TABLE warehouse_issue_sheet_lines ADD COLUMN source_assembly JSONB;
ALTER TABLE warehouse_issue_sheet_lines ADD COLUMN external_item_id UUID;
ALTER TABLE warehouse_issue_sheet_lines ADD COLUMN manual_item_match BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE warehouse_issue_sheet_source_snapshots (
  id BIGSERIAL PRIMARY KEY,
  source_system TEXT NOT NULL,
  external_id UUID,
  payload_hash VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  document JSONB,
  error_code TEXT,
  received_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_issue_sheet_snapshot_source_hash UNIQUE (source_system, payload_hash)
);
CREATE INDEX idx_issue_sheet_snapshot_history
  ON warehouse_issue_sheet_source_snapshots (source_system, external_id, id);

ALTER TABLE warehouse_issue_sheet_lines ADD COLUMN kit_line_id BIGINT;
ALTER TABLE warehouse_issue_sheet_lines ADD CONSTRAINT fk_issue_sheet_kit_line
  FOREIGN KEY (kit_line_id) REFERENCES warehouse_issue_sheet_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX idx_issue_sheet_kit_line ON warehouse_issue_sheet_lines(kit_line_id);

ALTER TABLE warehouse_issue_sheets ADD COLUMN canceled_by_source BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE warehouse_issue_sheets ADD COLUMN source_conflict JSONB, ADD COLUMN ignored_source_hash VARCHAR(64);
ALTER TABLE warehouse_issue_sheets ADD COLUMN source_warning TEXT;
ALTER TABLE warehouse_issue_sheets ADD COLUMN source_date TEXT;

ALTER TABLE "warehouse_issue_sheets"
  ADD COLUMN "pending_arrival_source" TEXT;

CREATE INDEX "idx_warehouse_issue_sheets_pending_arrival"
  ON "warehouse_issue_sheets" ("pending_arrival_source", "id")
  WHERE "pending_arrival_source" IS NOT NULL;
