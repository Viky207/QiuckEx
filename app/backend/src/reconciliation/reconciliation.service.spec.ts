import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ReconciliationService } from './reconciliation.service';
import { PrismaService } from '../prisma/prisma.service';
import { MetricsService } from '../metrics/metrics.service';
import { AuditService } from '../audit/audit.service';

/**
 * Integration tests for issue #723: real Horizon/Soroban ledger verification
 * replacing placeholder mirror counts. All 5 divergence classes are simulated
 * against mocked Horizon/Soroban RPC fixtures.
 */
describe('ReconciliationService (Horizon/Soroban ledger verification)', () => {
  let service: ReconciliationService;
  let prisma: any;
  let metrics: any;
  let audit: any;
  let horizonFetch: jest.Mock;
  let sorobanRpc: jest.Mock;

  const HORIZON_URL = 'https://horizon-testnet.stellar.org';
  const SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
  const ESCROW_CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';

  const basePayment = {
    id: 'pay_1',
    txHash: 'abc123',
    amount: '100.0000000',
    assetCode: 'USDC',
    assetIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    destination: 'GDESTINATIONACCOUNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    status: 'COMPLETED',
    escrowId: 'escrow_1',
  };

  const horizonTx = (overrides: Record<string, any> = {}) => ({
    hash: 'abc123',
    successful: true,
    ledger_attr: 12345,
    created_at: '2024-01-01T00:00:00Z',
    ...overrides,
  });

  const horizonOp = (overrides: Record<string, any> = {}) => ({
    id: 'op_1',
    transaction_hash: 'abc123',
    type: 'payment',
    source_account: 'GSOURCEACCOUNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    to: 'GDESTINATIONACCOUNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    asset_type: 'credit_alphanum4',
    asset_code: 'USDC',
    asset_issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    amount: '100.0000000',
    ...overrides,
  });

  const sorobanEscrow = (overrides: Record<string, any> = {}) => ({
    escrow_id: 'escrow_1',
    amount: '1000000000',
    asset_code: 'USDC',
    asset_issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    destination: 'GDESTINATIONACCOUNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    status: 'Released',
    ...overrides,
  });

  beforeEach(async () => {
    horizonFetch = jest.fn();
    sorobanRpc = jest.fn();

    prisma = {
      payment: {
        findMany: jest.fn().mockResolvedValue([basePayment]),
        findUnique: jest.fn().mockResolvedValue(basePayment),
      },
      reconciliationRun: {
        create: jest.fn().mockResolvedValue({ id: 'run_1' }),
        update: jest.fn().mockResolvedValue({ id: 'run_1' }),
      },
      irreconcilableRecord: {
        create: jest.fn().mockResolvedValue({ id: 'irr_1' }),
      },
    };

    metrics = {
      incrementReconciliationDivergence: jest.fn(),
      recordReconciliationRun: jest.fn(),
    };

    audit = {
      record: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReconciliationService,
        { provide: PrismaService, useValue: prisma },
        { provide: MetricsService, useValue: metrics },
        { provide: AuditService, useValue: audit },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => {
              if (key === 'HORIZON_URL') return HORIZON_URL;
              if (key === 'SOROBAN_RPC_URL') return SOROBAN_RPC_URL;
              if (key === 'ESCROW_CONTRACT_ID') return ESCROW_CONTRACT_ID;
              return undefined;
            },
          },
        },
      ],
    }).compile();

    service = module.get<ReconciliationService>(ReconciliationService);

    // Wire mocked transport into the service's Horizon/Soroban clients.
    (service as any).horizonFetch = horizonFetch;
    (service as any).sorobanRpc = sorobanRpc;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('reconciles cleanly when DB matches on-chain truth', async () => {
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions/')) {
        return { ok: true, json: async () => horizonTx() };
      }
      if (url.includes('/operations')) {
        return {
          ok: true,
          json: async () => ({
            _embedded: { records: [horizonOp()] },
            _links: { next: { href: '' } },
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    sorobanRpc.mockResolvedValue({ result: sorobanEscrow() });

    const result = await service.reconcilePayments();

    expect(result.divergences).toBe(0);
    expect(prisma.irreconcilableRecord.create).not.toHaveBeenCalled();
    expect(metrics.incrementReconciliationDivergence).not.toHaveBeenCalled();
  });

  it('flags amount_mismatch when DB amount differs from on-chain amount', async () => {
    prisma.payment.findMany.mockResolvedValue([
      { ...basePayment, amount: '99.0000000' },
    ]);
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions/')) {
        return { ok: true, json: async () => horizonTx() };
      }
      return {
        ok: true,
        json: async () => ({
          _embedded: { records: [horizonOp({ amount: '100.0000000' })] },
          _links: { next: { href: '' } },
        }),
      };
    });
    sorobanRpc.mockResolvedValue({ result: sorobanEscrow() });

    const result = await service.reconcilePayments();

    expect(result.divergences).toBeGreaterThan(0);
    expect(prisma.irreconcilableRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'amount_mismatch' }),
      }),
    );
    expect(metrics.incrementReconciliationDivergence).toHaveBeenCalledWith(
      'amount_mismatch',
    );
  });

  it('flags asset_mismatch when asset code/issuer differs', async () => {
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions/')) {
        return { ok: true, json: async () => horizonTx() };
      }
      return {
        ok: true,
        json: async () => ({
          _embedded: {
            records: [
              horizonOp({
                asset_code: 'EURC',
                asset_issuer:
                  'GDIFFERENTISSUERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
              }),
            ],
          },
          _links: { next: { href: '' } },
        }),
      };
    });
    sorobanRpc.mockResolvedValue({
      result: sorobanEscrow({
        asset_code: 'EURC',
        asset_issuer:
          'GDIFFERENTISSUERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      }),
    });

    const result = await service.reconcilePayments();

    expect(result.divergences).toBeGreaterThan(0);
    expect(prisma.irreconcilableRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'asset_mismatch' }),
      }),
    );
    expect(metrics.incrementReconciliationDivergence).toHaveBeenCalledWith(
      'asset_mismatch',
    );
  });

  it('flags missing_on_chain when DB payment has no Horizon transaction', async () => {
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions/')) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return {
        ok: true,
        json: async () => ({
          _embedded: { records: [] },
          _links: { next: { href: '' } },
        }),
      };
    });
    sorobanRpc.mockResolvedValue({ result: null });

    const result = await service.reconcilePayments();

    expect(result.divergences).toBeGreaterThan(0);
    expect(prisma.irreconcilableRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'missing_on_chain' }),
      }),
    );
    expect(metrics.incrementReconciliationDivergence).toHaveBeenCalledWith(
      'missing_on_chain',
    );
  });

  it('flags missing_in_db when Horizon has a transaction not present in DB', async () => {
    prisma.payment.findMany.mockResolvedValue([]);
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions')) {
        return {
          ok: true,
          json: async () => ({
            _embedded: { records: [horizonTx({ hash: 'orphan_tx' })] },
            _links: { next: { href: '' } },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          _embedded: { records: [horizonOp({ transaction_hash: 'orphan_tx' })] },
          _links: { next: { href: '' } },
        }),
      };
    });
    sorobanRpc.mockResolvedValue({ result: null });

    const result = await service.reconcilePayments();

    expect(result.divergences).toBeGreaterThan(0);
    expect(prisma.irreconcilableRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'missing_in_db' }),
      }),
    );
    expect(metrics.incrementReconciliationDivergence).toHaveBeenCalledWith(
      'missing_in_db',
    );
  });

  it('flags status_divergence when DB terminal status differs from on-chain status', async () => {
    prisma.payment.findMany.mockResolvedValue([
      { ...basePayment, status: 'PENDING' },
    ]);
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions/')) {
        return { ok: true, json: async () => horizonTx({ successful: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          _embedded: { records: [horizonOp()] },
          _links: { next: { href: '' } },
        }),
      };
    });
    sorobanRpc.mockResolvedValue({ result: sorobanEscrow({ status: 'Released' }) });

    const result = await service.reconcilePayments();

    expect(result.divergences).toBeGreaterThan(0);
    expect(prisma.irreconcilableRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'status_divergence' }),
      }),
    );
    expect(metrics.incrementReconciliationDivergence).toHaveBeenCalledWith(
      'status_divergence',
    );
  });

  it('never mutates on-chain state (read-only self-custody guarantee)', async () => {
    horizonFetch.mockImplementation(async (url: string) => {
      if (url.includes('/transactions/')) {
        return { ok: true, json: async () => horizonTx() };
      }
      return {
        ok: true,
        json: async () => ({
          _embedded: { records: [horizonOp()] },
          _links: { next: { href: '' } },
        }),
      };
    });
    sorobanRpc.mockResolvedValue({ result: sorobanEscrow() });

    await service.reconcilePayments();

    // Only read-only GET requests to Horizon are permitted.
    for (const [url, init] of horizonFetch.mock.calls) {
      expect(String(url)).toMatch(/^https:\/\//);
      if (init && init.method) {
        expect(init.method.toUpperCase()).toBe('GET');
      }
    }
    // Soroban RPC calls must be read-only simulations/queries, never submit.
    for (const [method] of sorobanRpc.mock.calls) {
      expect(String(method)).not.toMatch(/sendTransaction|submit/i);
    }
  });
});
