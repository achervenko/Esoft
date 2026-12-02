import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { OneCInvoiceSchedulerService } from './one-c-invoice-scheduler.service';
import { IntegrationRegistry } from '../../integrations/integration-registry';

const maxConcurrentSources = 2;

@Injectable()
export class OneCInvoiceScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(OneCInvoiceScheduler.name);
  private readonly abort = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private scan?: Promise<void>;
  private readonly active = new Map<string, Promise<unknown>>();
  private lastFlow = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: OneCInvoiceSchedulerService,
    private readonly registry?: IntegrationRegistry,
  ) {}

  onApplicationBootstrap() {
    this.tick();
    this.timer = setInterval(() => this.tick(), 1000);
    this.timer.unref();
  }

  private tick() {
    if (
      this.scan ||
      this.active.size >= maxConcurrentSources ||
      this.abort.signal.aborted
    )
      return;
    this.scan = this.dispatch()
      .catch(() =>
        this.logger.error('Не удалось проверить расписание обмена с 1С.'),
      )
      .finally(() => {
        this.scan = undefined;
      });
  }

  private async dispatch() {
    const scheduledFlows =
      this.registry
        ?.listFlows()
        .map(({ flowCode }) => flowCode)
        .filter(
          (code) =>
            typeof this.registry?.findFlow(code)?.runScheduled === 'function',
        ) ?? [];
    const sources = await this.prisma.integrationFlow.findMany({
      where: {
        flowCode: { in: ['warehouse.receipts', ...scheduledFlows] },
        isActive: true,
        source: { systemType: 'ONE_C', isActive: true },
        config: { path: ['enabled'], equals: true },
      },
      select: { sourceId: true, flowCode: true },
      orderBy: [{ sourceId: 'asc' }, { flowCode: 'asc' }],
    });
    // Resume after the last dispatched source so busy slots cannot starve later sources.
    const next = sources.findIndex(
      ({ sourceId, flowCode }) => `${sourceId}:${flowCode}` > this.lastFlow,
    );
    const start = next < 0 ? 0 : next;
    for (let offset = 0; offset < sources.length; offset++) {
      if (this.abort.signal.aborted || this.active.size >= maxConcurrentSources)
        return;
      const { sourceId, flowCode = 'warehouse.receipts' } =
        sources[(start + offset) % sources.length];
      const key = `${sourceId}:${flowCode}`;
      if (this.active.has(key)) continue;
      this.lastFlow = key;
      const handler = this.registry?.findFlow(flowCode);
      const attempt = (
        typeof handler?.runScheduled === 'function'
          ? handler.runScheduled(sourceId, this.abort.signal)
          : this.scheduler.run(sourceId, this.abort.signal)
      )
        .catch(() => {
          this.logger.error(`Не удалось завершить обмен с 1С (${flowCode}).`);
        })
        .finally(() => {
          this.active.delete(key);
        });
      this.active.set(key, attempt);
    }
  }

  async onModuleDestroy() {
    this.abort.abort();
    if (this.timer) clearInterval(this.timer);
    await this.scan;
    await Promise.allSettled(this.active.values());
  }
}
