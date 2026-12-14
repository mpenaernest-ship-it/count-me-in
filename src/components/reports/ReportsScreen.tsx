import React, { useMemo, useState, useEffect } from 'react';
import {
  FileBarChart,
  Printer,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Filter,
  MessageCircle,
  TrendingUp,
  TrendingDown,
  Users,
  Clock,
  RotateCcw,
  Eye,
} from 'lucide-react';
import { useAppStore } from '../../context/AppContext';
import { WhatsAppDirectService } from '../../services/whatsappDirectService';
import { AppPanel, Modal, PageHeading, SectionHeading } from '../common/UIComponents';
import {
  computeAveragePurchaseCostPerFineGramXaf,
  computeGoldProfitSummary,
  formatDate,
  formatMoney,
  formatNumber,
  goldKaratValue,
} from '../../utils/goldMath';

type ReportTab = 'analytics' | 'breakdown' | 'receivables' | 'rankings' | 'ledger';
type OperationTypeFilter = 'ALL' | 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'PURCHASE' | 'SALE' | 'EXCHANGE';
type PaymentModeFilter = 'ALL' | 'CASH' | 'BANK';

interface AccountStatementLine {
  id: string;
  timestamp: number | null;
  order?: number;
  date: string;
  service: string;
  description: string;
  reference: string;
  credit: number;
  debit: number;
}

function parseDateValue(raw?: string): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return new Date(`${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T00:00:00`);
  }
  const frMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (frMatch) {
    return new Date(`${frMatch[3]}-${frMatch[2]}-${frMatch[1]}T00:00:00`);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getStatementTimestamp(date?: string, createdAt?: string): number | null {
  const createdTimestamp = createdAt ? new Date(createdAt).getTime() : Number.NaN;
  if (Number.isFinite(createdTimestamp)) return createdTimestamp;

  const frenchDateMatch = date
    ?.trim()
    .match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (frenchDateMatch) {
    const [, day, month, year, hours = '00', minutes = '00', seconds = '00'] = frenchDateMatch;
    return new Date(`${year}-${month}-${day}T${hours}:${minutes}:${seconds}`).getTime();
  }

  const exactTimestamp = date ? new Date(date).getTime() : Number.NaN;
  if (Number.isFinite(exactTimestamp)) return exactTimestamp;

  return parseDateValue(date)?.getTime() ?? null;
}

function buildWhatsAppUrl(phone: string, message: string): string {
  const digits = phone.replace(/[^\d+]/g, '').replace(/^\+/, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

function getStatementService(title: string, description: string, isIncome?: boolean): string {
  const normalizedTitle = title.toLowerCase();
  const normalizedDescription = description.toLowerCase();
  const operationText = `${normalizedTitle} ${normalizedDescription}`;

  if (normalizedDescription.includes('retrait') || normalizedTitle.includes('retrait')) {
    return 'Décaissement';
  }
  if (operationText.includes('imputation')) {
    return isIncome ? 'Encaissement' : 'Décaissement';
  }
  if (operationText.includes('achat')) {
    return operationText.includes('devise') ? 'Achat de devise' : 'Achat d’or';
  }
  if (operationText.includes('vente')) {
    return operationText.includes('devise') ? 'Vente de devise' : 'Vente d’or';
  }
  if (operationText.includes('dépense')) return 'Dépense';
  if (operationText.includes('virement')) return 'Virement';
  if (operationText.includes('appro')) return 'Approvisionnement';
  if (operationText.includes('échange') || operationText.includes('change')) return 'Échange de devise';
  if (operationText.includes('encaisse') || operationText.includes('dépôt')) {
    return isIncome ? 'Encaissement' : 'Décaissement';
  }
  return title;
}

export const ReportsScreen: React.FC = () => {
  const store = useAppStore();

  const canAnalytics = store.canAccessService(9, 'reports.analytics');
  const canBreakdown = store.canAccessService(9, 'reports.breakdown');
  const canReceivables = store.canAccessService(9, 'reports.receivables');
  const canRankings = store.canAccessService(9, 'reports.rankings');
  const canLedger = store.canAccessService(9, 'reports.ledger');

  const allowedReportTabs: ReportTab[] = [
    ...(canAnalytics ? ['analytics' as const] : []),
    ...(canBreakdown ? ['breakdown' as const] : []),
    ...(canReceivables ? ['receivables' as const] : []),
    ...(canRankings ? ['rankings' as const] : []),
    ...(canLedger ? ['ledger' as const] : []),
  ];

  const [activeTab, setActiveTab] = useState<ReportTab>(() => allowedReportTabs[0] ?? 'analytics');

  useEffect(() => {
    if (allowedReportTabs.length > 0 && !allowedReportTabs.includes(activeTab)) {
      setActiveTab(allowedReportTabs[0]);
    }
  }, [canAnalytics, canBreakdown, canReceivables, canRankings, canLedger]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [opType, setOpType] = useState<OperationTypeFilter>('ALL');
  const [selectedContactId, setSelectedContactId] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [paymentMode, setPaymentMode] = useState<PaymentModeFilter>('ALL');
  const [autoWhatsAppNotify, setAutoWhatsAppNotify] = useState(true);
  const [lastNotifiedOpId, setLastNotifiedOpId] = useState<string | null>(null);
  const [showPrintPreview, setShowPrintPreview] = useState(false);

  const selectedContact = useMemo(
    () => store.contacts.find((c) => c.id === selectedContactId) || null,
    [store.contacts, selectedContactId]
  );

  const matchesDateRange = (rawDate?: string) => {
    if (!startDate && !endDate) return true;
    const d = parseDateValue(rawDate);
    if (!d) return true;
    if (startDate) {
      const s = new Date(`${startDate}T00:00:00`);
      if (d < s) return false;
    }
    if (endDate) {
      const e = new Date(`${endDate}T23:59:59`);
      if (d > e) return false;
    }
    return true;
  };

  const matchesContact = (text?: string) => {
    if (selectedContactId === 'ALL' || !selectedContact) return true;
    const target = (text || '').toLowerCase();
    if (target.includes(selectedContact.name.toLowerCase())) return true;
    if (selectedContact.reference && target.includes(selectedContact.reference.toLowerCase())) return true;
    if (selectedContact.id && target.includes(selectedContact.id.toLowerCase())) return true;
    const phoneDigits = selectedContact.phone.replace(/\D/g, '');
    return phoneDigits.length >= 6 && target.replace(/\D/g, '').includes(phoneDigits);
  };

  const matchesPaymentMode = (text?: string) => {
    if (paymentMode === 'ALL') return true;
    const t = (text || '').toLowerCase();
    const isBank = t.includes('banque') || t.includes('virement') || t.includes('bank') || t.includes('ecobank') || t.includes('uba') || t.includes('bicec') || t.includes('afriland') || t.includes('sgbc');
    if (paymentMode === 'BANK') return isBank;
    return !isBank;
  };

  const matchesOperationFilters = (op: (typeof store.operations)[number]) => {
    if (!matchesContact(`${op.title} ${op.subtitle}`)) return false;
    if (!matchesPaymentMode(`${op.title} ${op.subtitle}`)) return false;
    if (categoryFilter !== 'ALL' && op.title !== categoryFilter) return false;
    if (opType === 'INCOME' && (!op.isIncome || op.isTransfer)) return false;
    if (opType === 'EXPENSE' && (op.isIncome || op.isTransfer)) return false;
    if (opType === 'TRANSFER' && !op.isTransfer) return false;
    if (opType === 'PURCHASE' && !op.title.toLowerCase().includes('achat')) return false;
    if (opType === 'SALE' && !op.title.toLowerCase().includes('vente')) return false;
    if (opType === 'EXCHANGE' && !op.title.toLowerCase().includes('change') && !op.title.toLowerCase().includes('devise')) return false;
    return true;
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    store.operations.forEach((op) => {
      if (op.title) set.add(op.title);
    });
    return Array.from(set).sort();
  }, [store.operations]);

  const filteredOperations = useMemo(() => {
    return store.operations.filter((op) => {
      if (!matchesDateRange(op.date)) return false;
      return matchesOperationFilters(op);
    }).sort((a, b) => {
      const first = parseDateValue(a.date)?.getTime() ?? 0;
      const second = parseDateValue(b.date)?.getTime() ?? 0;
      return second - first;
    });
  }, [store.operations, startDate, endDate, selectedContactId, selectedContact, paymentMode, categoryFilter, opType]);

  const filteredPurchases = useMemo(() => {
    return store.purchases.filter((p) => {
      if (!matchesDateRange(p.purchasedAt)) return false;
      if (!matchesContact(p.supplier)) return false;
      return true;
    });
  }, [store.purchases, startDate, endDate, selectedContactId, selectedContact]);

  const filteredSales = useMemo(() => {
    return store.saleRecords.filter((s) => {
      if (!matchesDateRange(s.date)) return false;
      if (!matchesContact(s.clientName)) return false;
      return true;
    });
  }, [store.saleRecords, startDate, endDate, selectedContactId, selectedContact]);

  const filteredExchanges = useMemo(() => {
    return store.currencyStockMovements.filter((m) => {
      if (!matchesDateRange(m.date)) return false;
      if (!matchesContact(m.label)) return false;
      return true;
    });
  }, [store.currencyStockMovements, startDate, endDate, selectedContactId, selectedContact]);

  const incomeTotal = useMemo(
    () => filteredOperations.filter((op) => op.isIncome && !op.isTransfer).reduce((sum, op) => sum + op.amount, 0),
    [filteredOperations]
  );

  const expensesTotal = useMemo(
    () => filteredOperations.filter((op) => !op.isIncome && !op.isTransfer).reduce((sum, op) => sum + op.amount, 0),
    [filteredOperations]
  );

  const transfersTotal = useMemo(
    () => filteredOperations.filter((op) => op.isTransfer).reduce((sum, op) => sum + op.amount, 0),
    [filteredOperations]
  );

  const totalPurchasesAmount = useMemo(
    () => filteredPurchases.reduce((sum, p) => sum + p.amount, 0),
    [filteredPurchases]
  );

  const totalSalesAmount = useMemo(
    () => filteredSales.reduce((sum, s) => sum + (s.grossRevenueXaf ?? s.grossRevenueUsd * (s.usdToXafRate ?? 600)), 0),
    [filteredSales]
  );

  const operationLossesTotal = useMemo(
    () =>
      filteredOperations
        .filter((op) => !op.isIncome && (op.title.toLowerCase().includes('perte') || op.title.toLowerCase().includes('écart') || op.title.toLowerCase().includes('manquant')))
        .reduce((sum, op) => sum + op.amount, 0),
    [filteredOperations]
  );

  const averagePurchaseCostPerFineGramXaf = useMemo(
    () => computeAveragePurchaseCostPerFineGramXaf(store.purchases),
    [store.purchases]
  );

  const soldGoldPurchaseSummary = useMemo(
    () => computeGoldProfitSummary({
      purchases: store.purchases,
      saleRecords: store.saleRecords,
      stockMovements: store.stockMovements,
      goldCurrencyMovements: store.goldCurrencyMovements,
    }),
    [store.purchases, store.saleRecords, store.stockMovements, store.goldCurrencyMovements]
  );

  const meltingLossSummary = useMemo(
    () =>
      filteredSales.reduce(
        (totals, sale) => {
          const postMeltBar = sale.bars.find((bar) =>
            bar.barRef.toUpperCase().includes('APRÈS FONTE')
          );
          const isDirectSale =
            sale.bars.length > 0 &&
            sale.bars.every((bar) => bar.barRef.toUpperCase().includes('VENTE DIRECTE'));

          const linkedPurchaseIds = sale.purchaseIds?.length ? new Set(sale.purchaseIds) : null;
          const linkedPurchases = store.purchases.filter(
            (purchase) =>
              !purchase.cancelledAt &&
              (linkedPurchaseIds
                ? linkedPurchaseIds.has(purchase.id)
                : purchase.saleReference === sale.reference)
          );
          const purchaseWeight = linkedPurchases.reduce(
            (total, purchase) =>
              total +
              (purchase.netWeightGrams ??
                Math.max(0, (purchase.grossWeightGrams || 0) - (purchase.nonGoldWeightGrams || 0))),
            0
          );

          const dubaiBarWeight =
            sale.bars
              .filter((bar) => !bar.barRef.toUpperCase().includes('APRÈS FONTE'))
              .reduce((sum, bar) => sum + (bar.barWeight || 0) + (bar.sampleWeight || 0), 0) ||
            sale.totalGeneralWeightGrams + (sale.totalSampleWeightGrams || 0);

          const explicitPostMeltWeight =
            typeof sale.postMeltWeightGrams === 'number' && sale.postMeltWeightGrams > 0
              ? sale.postMeltWeightGrams + (sale.postMeltSampleWeightGrams || 0)
              : postMeltBar && (postMeltBar.barWeight > 0 || postMeltBar.sampleWeight > 0)
                ? (postMeltBar.barWeight || 0) + (postMeltBar.sampleWeight || 0)
                : 0;

          const lossAlreadyBooked = filteredOperations.some((operation) => {
            const title = operation.title.toLowerCase();
            const isLossOperation =
              !operation.isIncome &&
              (title.includes('perte') || title.includes('écart') || title.includes('manquant'));
            const description = `${operation.title} ${operation.subtitle} ${operation.notes || ''}`.toLowerCase();
            return isLossOperation && description.includes(sale.reference.toLowerCase());
          });

          const dubaiLostWeight =
            !isDirectSale && explicitPostMeltWeight > 0 && dubaiBarWeight > 0
              ? Math.max(0, dubaiBarWeight - explicitPostMeltWeight)
              : 0;
          const totalSaleLostWeight = dubaiLostWeight;

          if (totalSaleLostWeight > 0) {
            const linkedPurchasesCost = linkedPurchases.reduce(
              (total, purchase) => total + purchase.amount,
              0
            );
            const purchaseCostXaf =
              typeof sale.purchaseCostXaf === 'number' && sale.purchaseCostXaf > 0
                ? sale.purchaseCostXaf
                : linkedPurchasesCost;
            const referenceWeight = purchaseWeight > 0 ? purchaseWeight : dubaiBarWeight;

            let estimatedLossXaf = 0;
            if (!lossAlreadyBooked) {
              if (Number.isFinite(purchaseCostXaf) && purchaseCostXaf > 0 && referenceWeight > 0) {
                estimatedLossXaf = (totalSaleLostWeight / referenceWeight) * purchaseCostXaf;
              } else if (averagePurchaseCostPerFineGramXaf > 0) {
                const carat = sale.postMeltCarat || sale.averageCarat || 24;
                estimatedLossXaf =
                  ((totalSaleLostWeight * carat) / 24) * averagePurchaseCostPerFineGramXaf;
              }
            }

            return {
              weightGrams: totals.weightGrams + totalSaleLostWeight,
              amountXaf: totals.amountXaf + estimatedLossXaf,
            };
          }

          const reconciliationLosses = store.stockMovements.filter(
            (mov) =>
              mov.type === 'Correction' &&
              mov.referenceId === sale.reference &&
              mov.weightGrams < 0 &&
              (mov.label.toLowerCase().includes('perte') || mov.label.toLowerCase().includes('écart'))
          );
          if (reconciliationLosses.length === 0) return totals;

          const fallbackLostWeight = reconciliationLosses.reduce(
            (sum, mov) => sum + Math.abs(mov.weightGrams),
            0
          );
          const fallbackLostFineGrams = reconciliationLosses.reduce((sum, mov) => {
            const k = mov.karat ? goldKaratValue(mov.karat) ?? 24 : 24;
            return sum + (Math.abs(mov.weightGrams) * k) / 24;
          }, 0);
          const estimatedFallbackXaf =
            !lossAlreadyBooked && averagePurchaseCostPerFineGramXaf > 0
              ? fallbackLostFineGrams * averagePurchaseCostPerFineGramXaf
              : 0;

          return {
            weightGrams: totals.weightGrams + fallbackLostWeight,
            amountXaf: totals.amountXaf + estimatedFallbackXaf,
          };
        },
        { weightGrams: 0, amountXaf: 0 }
      ),
    [filteredSales, filteredOperations, store.purchases, store.stockMovements, averagePurchaseCostPerFineGramXaf]
  );
  const lossesTotal = operationLossesTotal + Math.round(meltingLossSummary.amountXaf);

  const operatingExpensesTotal = useMemo(
    () =>
      store.operations
        .filter((op) => {
          if (op.isIncome || op.isTransfer) return false;
          if (!op.title.toLowerCase().startsWith('dépense opex')) return false;
          if (!matchesDateRange(op.date)) return false;
          return matchesContact(`${op.beneficiary || ''} ${op.notes || ''}`);
        })
        .reduce((sum, op) => sum + op.amount, 0),
    [store.operations, startDate, endDate, selectedContactId, selectedContact]
  );

  // Entrées à recevoir & Sorties à payer (toutes opérations à crédit / solde restant)
  interface PendingReportItem {
    id: string;
    sourceType: 'Vente Or' | 'Vente Devise' | 'Achat Or' | 'Achat Devise' | 'Opération';
    title: string;
    subtitle: string;
    date: string;
    dueDate?: string;
    amount: number;
  }

  const pendingReceivables = useMemo<PendingReportItem[]>(() => {
    const items: PendingReportItem[] = [];

    // 1. Ventes d'or à crédit / solde client restant
    filteredSales.forEach((s) => {
      if (s.balanceRemainingUsd > 0.01) {
        const remainingXaf =
          s.balanceRemainingXaf ??
          Math.round(s.balanceRemainingUsd * (s.usdToXafRate ?? store.purchaseFormulaConfig.officialUsdRate ?? 600));
        if (remainingXaf > 0) {
          items.push({
            id: `rec-sale-${s.id}`,
            sourceType: 'Vente Or',
            title: `${s.reference} · ${s.clientName}`,
            subtitle: `${s.totalPureWeight24kGrams.toFixed(2)} g 24K · Reste $${s.balanceRemainingUsd.toFixed(2)}`,
            date: s.date,
            dueDate: s.dueDate,
            amount: remainingXaf,
          });
        }
      }
    });

    // 2. Ventes de devises à crédit (Solde physique + Devise d'or)
    [...store.currencyStockMovements, ...store.goldCurrencyMovements].forEach((m) => {
      if (!m.type.toLowerCase().startsWith('vente')) return;
      if (!matchesDateRange(m.date)) return;
      if (!matchesContact(`${m.contact || ''} ${m.label}`)) return;
      const rem = m.creditStatus === 'settled' ? 0 : m.remainingXaf ?? 0;
      if (rem > 0) {
        items.push({
          id: `rec-cur-${m.id}`,
          sourceType: 'Vente Devise',
          title: `${m.type} · ${m.contact || m.label}`,
          subtitle: `${Math.abs(m.amount).toLocaleString('fr-FR')} ${m.currency} · Encaissé ${formatMoney(m.paidXaf ?? 0)} F`,
          date: m.date,
          dueDate: m.dueDate,
          amount: rem,
        });
      }
    });

    // 3. Autres opérations entrantes non soldées (hors doublons devises)
    filteredOperations.forEach((op) => {
      if (op.isProcessed || !op.isIncome || op.isTransfer) return;
      if (op.id.startsWith('op-cursell-') || op.id.startsWith('op-gcursell-')) return;
      if (op.amount <= 0) return;
      items.push({
        id: `rec-op-${op.id}`,
        sourceType: 'Opération',
        title: op.title,
        subtitle: op.subtitle,
        date: op.date,
        amount: op.amount,
      });
    });

    return items;
  }, [
    filteredSales,
    store.currencyStockMovements,
    store.goldCurrencyMovements,
    store.purchaseFormulaConfig.officialUsdRate,
    filteredOperations,
    startDate,
    endDate,
    selectedContactId,
    selectedContact,
  ]);

  const pendingPayables = useMemo<PendingReportItem[]>(() => {
    const items: PendingReportItem[] = [];
    const purchaseOpIds = new Set(
      store.purchases
        .filter((p) => p.id.startsWith('purch-'))
        .map((p) => `op-${p.id.slice('purch-'.length)}`)
    );

    // 1. Achats d'or à crédit / acompte fournisseur
    filteredPurchases.forEach((p) => {
      if (p.cancelledAt) return;
      const paid = (p.payments || []).reduce((sum, pay) => sum + pay.amount, 0);
      const remaining = Math.max(0, p.amount - paid);
      if (remaining > 0) {
        items.push({
          id: `pay-purch-${p.id}`,
          sourceType: 'Achat Or',
          title: `${p.reference} · ${p.supplier}`,
          subtitle: `${p.goldCategory}${p.netWeightGrams ? ` · ${p.netWeightGrams.toFixed(2)} g` : ''} · Réglé ${formatMoney(paid)} F`,
          date: p.purchasedAt,
          dueDate: p.dueDate,
          amount: remaining,
        });
      }
    });

    // 2. Achats de devises à crédit (Solde physique + Devise d'or)
    [...store.currencyStockMovements, ...store.goldCurrencyMovements].forEach((m) => {
      if (!m.type.toLowerCase().startsWith('achat')) return;
      if (!matchesDateRange(m.date)) return;
      if (!matchesContact(`${m.contact || ''} ${m.label}`)) return;
      const rem = m.creditStatus === 'settled' ? 0 : m.remainingXaf ?? 0;
      if (rem > 0) {
        items.push({
          id: `pay-cur-${m.id}`,
          sourceType: 'Achat Devise',
          title: `${m.type} · ${m.contact || m.label}`,
          subtitle: `${Math.abs(m.amount).toLocaleString('fr-FR')} ${m.currency} · Réglé ${formatMoney(m.paidXaf ?? 0)} F`,
          date: m.date,
          dueDate: m.dueDate,
          amount: rem,
        });
      }
    });

    // 3. Autres opérations sortantes non soldées (hors doublons achats or & devises)
    filteredOperations.forEach((op) => {
      if (op.isProcessed || op.isIncome || op.isTransfer) return;
      if (purchaseOpIds.has(op.id)) return;
      if (op.id.startsWith('op-curbuy-') || op.id.startsWith('op-gcurbuy-')) return;
      if (op.amount <= 0) return;
      items.push({
        id: `pay-op-${op.id}`,
        sourceType: 'Opération',
        title: op.title,
        subtitle: op.subtitle,
        date: op.date,
        amount: op.amount,
      });
    });

    return items;
  }, [
    filteredPurchases,
    store.purchases,
    store.currencyStockMovements,
    store.goldCurrencyMovements,
    filteredOperations,
    startDate,
    endDate,
    selectedContactId,
    selectedContact,
  ]);

  const totalReceivables = useMemo(
    () => pendingReceivables.reduce((sum, item) => sum + item.amount, 0),
    [pendingReceivables]
  );
  const totalPayables = useMemo(
    () => pendingPayables.reduce((sum, item) => sum + item.amount, 0),
    [pendingPayables]
  );

  // Classement Meilleurs Fournisseurs & Clients (Or et Devises)
  const topSuppliersGold = useMemo(() => {
    const map = new Map<string, { name: string; totalFcfa: number; grams: number; count: number }>();
    filteredPurchases.forEach((p) => {
      const key = p.supplier || 'Fournisseur divers';
      const prev = map.get(key) || { name: key, totalFcfa: 0, grams: 0, count: 0 };
      prev.totalFcfa += p.amount;
      prev.grams += p.netWeightGrams ?? p.grossWeightGrams ?? 0;
      prev.count += 1;
      map.set(key, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.totalFcfa - a.totalFcfa).slice(0, 10);
  }, [filteredPurchases]);

  const topClientsGold = useMemo(() => {
    const map = new Map<string, { name: string; totalFcfa: number; grams: number; count: number }>();
    filteredSales.forEach((s) => {
      const key = s.clientName || 'Client divers';
      const prev = map.get(key) || { name: key, totalFcfa: 0, grams: 0, count: 0 };
      prev.totalFcfa += s.grossRevenueXaf ?? s.grossRevenueUsd * (s.usdToXafRate ?? 600);
      prev.grams += s.totalGeneralWeightGrams;
      prev.count += 1;
      map.set(key, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.totalFcfa - a.totalFcfa).slice(0, 10);
  }, [filteredSales]);

  const topClientsCurrency = useMemo(() => {
    const map = new Map<string, { name: string; totalFcfa: number; count: number }>();
    filteredExchanges.forEach((ex) => {
      const key = ex.label || 'Client Change';
      const prev = map.get(key) || { name: key, totalFcfa: 0, count: 0 };
      prev.totalFcfa += ex.totalXaf ?? 0;
      prev.count += 1;
      map.set(key, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.totalFcfa - a.totalFcfa).slice(0, 10);
  }, [filteredExchanges]);

  const findContactForOperation = (title: string, subtitle: string) => {
    const haystack = `${title} ${subtitle}`.toLowerCase();
    return store.contacts.find((c) => c.phone && haystack.includes(c.name.toLowerCase())) || null;
  };

  const handleSendWhatsApp = async (opId: string, contactName: string, phone: string, title: string, amount: number, date: string, isIncome: boolean) => {
    const msg = `Bonjour ${contactName}, CAMS GOLD vous informe de l'opération suivante : ${title} (${isIncome ? '+' : ''}${formatMoney(amount)} FCFA) enregistrée le ${date}. Merci pour votre confiance.`;
    setLastNotifiedOpId(opId);
    try {
      const status = await WhatsAppDirectService.getStatus();
      if (status.apiConfigured || status.status === 'connected') {
        await WhatsAppDirectService.sendText(phone, msg);
        return;
      }
    } catch {
      // fallback to wa.me below
    }
    const url = buildWhatsAppUrl(phone, msg);
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const resetFilters = () => {
    setStartDate('');
    setEndDate('');
    setOpType('ALL');
    setSelectedContactId('ALL');
    setCategoryFilter('ALL');
    setPaymentMode('ALL');
  };

  return (
    <div className="p-4 sm:p-7 max-w-7xl mx-auto space-y-6">
      <div className="no-print">
        <PageHeading
          eyebrow="Gestion · Synthèse & Analytique"
          title="Rapports d'Activité"
          action={
            <div className="flex items-center gap-2">
              <button
                onClick={() => setAutoWhatsAppNotify((v) => !v)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                  autoWhatsAppNotify
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-white border-gray-200 text-gray-600'
                }`}
                title="Notification WhatsApp automatique pour les opérations liées à un contact"
              >
                <MessageCircle size={14} />
                <span>WhatsApp Auto : {autoWhatsAppNotify ? 'ON' : 'OFF'}</span>
              </button>
              <button
                onClick={() => setShowPrintPreview(true)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#192A24] hover:bg-[#253D34] text-white text-xs font-bold cursor-pointer shadow-xs"
              >
                <Printer size={15} />
                <span>Imprimer le rapport</span>
              </button>
            </div>
          }
        />
      </div>

      {/* Printable Report Header */}
      <div className="hidden print:block border-b-2 border-black pb-4 mb-6">
        <div className="flex justify-between items-center">
          <div>
            <h1 className="text-2xl font-black">CAMS GOLD</h1>
            <p className="text-sm">Rapport analytique financier et opérationnel</p>
          </div>
          <div className="text-right text-xs">
            <div>Édité le {new Date().toLocaleDateString('fr-FR')}</div>
            <div>Opérateur : {store.userName}</div>
            {(startDate || endDate) && (
              <div>Période : {startDate || '...'} au {endDate || '...'}</div>
            )}
          </div>
        </div>
      </div>

      {/* Multi-criteria Filter Bar */}
      <AppPanel className="no-print space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#192A24]">
            <Filter size={15} className="text-[#D39725]" />
            <span>Filtres de génération du rapport</span>
          </div>
          <button
            onClick={resetFilters}
            className="flex items-center gap-1 text-xs font-bold text-[#7D8176] hover:text-[#192A24] cursor-pointer"
          >
            <RotateCcw size={13} />
            <span>Réinitialiser</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-[#7D8176] mb-1">Date début</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E8D8BE] bg-[#FAF8F3] text-xs font-semibold text-[#192A24]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#7D8176] mb-1">Date fin</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E8D8BE] bg-[#FAF8F3] text-xs font-semibold text-[#192A24]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#7D8176] mb-1">Type d'opération</label>
            <select
              value={opType}
              onChange={(e) => setOpType(e.target.value as OperationTypeFilter)}
              className="w-full px-3 py-2 rounded-xl border border-[#E8D8BE] bg-[#FAF8F3] text-xs font-semibold text-[#192A24]"
            >
              <option value="ALL">Toutes les opérations</option>
              <option value="INCOME">Entrées / Crédits</option>
              <option value="EXPENSE">Sorties / Dépenses</option>
              <option value="PURCHASE">Achats</option>
              <option value="SALE">Ventes</option>
              <option value="EXCHANGE">Change / Devises</option>
              <option value="TRANSFER">Approvisionnements</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#7D8176] mb-1">Contact (Client / Fournisseur)</label>
            <select
              value={selectedContactId}
              onChange={(e) => setSelectedContactId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E8D8BE] bg-[#FAF8F3] text-xs font-semibold text-[#192A24]"
            >
              <option value="ALL">Tous les contacts</option>
              {store.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.roles.join(', ') || 'Contact'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#7D8176] mb-1">Catégorie / Libellé</label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E8D8BE] bg-[#FAF8F3] text-xs font-semibold text-[#192A24]"
            >
              <option value="ALL">Toutes catégories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#7D8176] mb-1">Mode de paiement</label>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as PaymentModeFilter)}
              className="w-full px-3 py-2 rounded-xl border border-[#E8D8BE] bg-[#FAF8F3] text-xs font-semibold text-[#192A24]"
            >
              <option value="ALL">Tous (Cash & Banque)</option>
              <option value="CASH">Cash / Caisse</option>
              <option value="BANK">Banque / Virement</option>
            </select>
          </div>
        </div>
      </AppPanel>

      {/* Navigation Tabs */}
      {allowedReportTabs.length === 0 ? (
        <AppPanel className="p-8 text-center text-xs text-gray-500">
          Aucun onglet de rapport n’est autorisé pour votre compte. Contactez l’administrateur.
        </AppPanel>
      ) : (
        <div className="no-print flex flex-wrap gap-2">
          {[
            { id: 'analytics' as ReportTab, label: 'Analytique Financier', allowed: canAnalytics },
            { id: 'breakdown' as ReportTab, label: 'Ventes, Achats, Pertes & Dépenses', allowed: canBreakdown },
            { id: 'receivables' as ReportTab, label: 'Entrées à recevoir & Sorties à payer', allowed: canReceivables },
            { id: 'rankings' as ReportTab, label: 'Meilleurs Fournisseurs & Clients', allowed: canRankings },
            { id: 'ledger' as ReportTab, label: `Grand Livre & WhatsApp (${filteredOperations.length})`, allowed: canLedger },
          ]
            .filter((tab) => tab.allowed)
            .map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? 'bg-[#192A24] text-[#F2BD45] shadow-xs'
                    : 'bg-white border border-[#E8D8BE] text-[#192A24] hover:bg-[#FAF8F3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
        </div>
      )}

      {/* TAB 1: ANALYTICS */}
      {activeTab === 'analytics' && canAnalytics && (
        <AppPanel className="space-y-6">
          <SectionHeading
            title="Rapport analytique financier détaillé"
            icon={<FileBarChart size={20} />}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(() => {
              const revenue = totalSalesAmount > 0 ? totalSalesAmount : incomeTotal;
              const cogs = soldGoldPurchaseSummary.totalSoldGoldPurchaseCostXaf;
              const grossProfit = revenue - cogs;
              const grossMarginPct = revenue > 0 ? ((grossProfit / revenue) * 100).toFixed(1) : '0.0';
              const opex = operatingExpensesTotal;
              const netIncome = grossProfit - opex - lossesTotal;
              const cashFlows = incomeTotal - expensesTotal;
              const endingCash = store.totalTreasury;

              return (
                <>
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-xs font-bold text-emerald-800 uppercase tracking-wider mb-1">
                      Revenue (Revenus)
                    </div>
                    <div className="text-xl font-black text-emerald-700">
                      {formatMoney(revenue)} FCFA
                    </div>
                    <div className="text-[11px] text-emerald-600 mt-1">Ventes & entrées</div>
                  </div>

                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-xs font-bold text-amber-800 uppercase tracking-wider mb-1">
                      COGS (Coût d'achat)
                    </div>
                    <div className="text-xl font-black text-amber-700">
                      {formatMoney(cogs)} FCFA
                    </div>
                    <div className="text-[11px] text-amber-600 mt-1">
                      Coût des achats d'or déjà vendu
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-[#FAF8F3] border border-[#E8D8BE]">
                    <div className="text-xs font-bold text-[#7D8176] uppercase tracking-wider mb-1">
                      Gross Profit (Marge Brute)
                    </div>
                    <div className={`text-xl font-black ${grossProfit >= 0 ? 'text-[#192A24]' : 'text-red-700'}`}>
                      {formatMoney(grossProfit)} FCFA
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1">Revenue - COGS</div>
                  </div>

                  <div className="p-4 rounded-xl bg-blue-50 border border-blue-200">
                    <div className="text-xs font-bold text-blue-800 uppercase tracking-wider mb-1">
                      Gross Margin %
                    </div>
                    <div className="text-xl font-black text-blue-700">
                      {grossMarginPct}%
                    </div>
                    <div className="text-[11px] text-blue-600 mt-1">(Revenue - COGS) / Revenue</div>
                  </div>

                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-xs font-bold text-rose-800 uppercase tracking-wider mb-1">
                      Opex (Charges)
                    </div>
                    <div className="text-xl font-black text-rose-700">
                      {formatMoney(opex)} FCFA
                    </div>
                    <div className="text-[11px] text-rose-600 mt-1">Salaires, loyer, eau/élec, admin...</div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Net Income (Résultat Net)
                    </div>
                    <div className={`text-xl font-black ${netIncome >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {formatMoney(netIncome)} FCFA
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">Gross Profit - Opex - Pertes</div>
                  </div>

                  <div className="p-4 rounded-xl bg-indigo-50 border border-indigo-200">
                    <div className="text-xs font-bold text-indigo-800 uppercase tracking-wider mb-1">
                      Cash Flows (Flux)
                    </div>
                    <div className={`text-xl font-black ${cashFlows >= 0 ? 'text-indigo-700' : 'text-red-700'}`}>
                      {formatMoney(cashFlows)} FCFA
                    </div>
                    <div className="text-[11px] text-indigo-600 mt-1">Entrées - Sorties période</div>
                  </div>

                  <div className="p-4 rounded-xl bg-[#FAF8F3] border border-[#E8D8BE]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#7D8176] uppercase tracking-wider mb-1">
                      <Wallet size={14} className="text-[#D39725]" />
                      <span>Ending Cash (Trésorerie)</span>
                    </div>
                    <div className="text-xl font-black text-[#192A24]">
                      {formatMoney(endingCash)} FCFA
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1">Caisse + comptes bancaires</div>
                  </div>
                </>
              );
            })()}
          </div>

          <div className="p-5 rounded-2xl bg-gradient-to-br from-[#192A24] to-[#253D34] text-white space-y-4 shadow-md">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#F2BD45] flex items-center gap-1.5">
                  <CheckCircle2 size={15} className="text-[#F2BD45]" />
                  <span>Rapport de Rentabilité · Bénéfices Nets Réalisés</span>
                </div>
                <h3 className="text-lg font-black text-white mt-0.5">
                  Total Bénéfice d'Or et de Devises
                </h3>
              </div>
              <div className="text-right">
                <div className="text-xs text-white/70">Résultat net d'exploitation</div>
                <div className="text-2xl font-black text-[#F2BD45]">
                  {formatMoney(store.totalProfit)} FCFA
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-white/10 border border-white/15">
                <div className="text-[11px] font-bold text-[#F2BD45] uppercase tracking-wider">
                  Bénéfice d&apos;Or
                </div>
                <div className="text-xl font-black text-white mt-1">
                  {formatMoney(store.goldProfit)} <span className="text-xs font-normal">FCFA</span>
                </div>
                <div className="text-[11px] text-white/60 mt-1">
                  Vente devise d&apos;or − Achat de l&apos;or vendu
                </div>
              </div>

              <div className="p-4 rounded-xl bg-white/10 border border-white/15">
                <div className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
                  Bénéfice Devises (Change & Spread)
                </div>
                <div className="text-xl font-black text-white mt-1">
                  {formatMoney(store.currencyProfit)} <span className="text-xs font-normal">FCFA</span>
                </div>
                <div className="text-[11px] text-white/60 mt-1">
                  Sur {store.currencyStockMovements.filter((m) => m.type === 'Vente devise').length} vente(s) de devises
                </div>
              </div>

              <div className="p-4 rounded-xl bg-white/15 border border-[#F2BD45]/40">
                <div className="text-[11px] font-bold text-white uppercase tracking-wider">
                  Approvisionnements inter-comptes
                </div>
                <div className="text-xl font-black text-[#F2BD45] mt-1">
                  {formatMoney(transfersTotal)} <span className="text-xs font-normal text-white">FCFA</span>
                </div>
                <div className="text-[11px] text-white/70 mt-1">
                  Neutres sur résultat net
                </div>
              </div>
            </div>
          </div>

          {(() => {
            const goldSummary = computeGoldProfitSummary({
              purchases: store.purchases,
              saleRecords: store.saleRecords,
              stockMovements: store.stockMovements,
              goldCurrencyMovements: store.goldCurrencyMovements,
            });

            return (
              <div className="rounded-2xl border border-[#E8D8BE] bg-white overflow-hidden">
                <div className="p-4 bg-[#FAF8F3] border-b border-[#E8D8BE] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-black text-[#192A24]">
                      Détail du calcul du Bénéfice d&apos;Or ({formatMoney(goldSummary.goldProfitXaf)} FCFA)
                    </h4>
                    <p className="text-[11px] text-gray-600 mt-0.5 font-mono">
                      Formule : <strong>Total Vente de devise de l&apos;or vendu</strong> − <strong>Total Achat de l&apos;or qui a été vendu</strong> = <strong>Bénéfice Or</strong>
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-[#9E731B] bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                    {goldSummary.goldCurrencySales.length} vente(s) devise d&apos;or · {goldSummary.soldPurchases.length} achat(s) vendu(s)
                  </span>
                </div>

                {/* Synthèse des 3 termes de la formule */}
                <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 border-b border-[#EFE6D5] bg-[#FFFDF9]">
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                      Total Vente devise de l&apos;or vendu
                    </div>
                    <div className="text-lg font-black text-emerald-700 font-mono mt-1">
                      +{formatMoney(goldSummary.totalGoldCurrencySaleXaf)} FCFA
                    </div>
                    <div className="text-[11px] text-emerald-700/80 mt-0.5">
                      {goldSummary.goldCurrencySales.length} opération(s) « Vente devise d’or »
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-900">
                      Total Achat de l&apos;or qui a été vendu
                    </div>
                    <div className="text-lg font-black text-amber-800 font-mono mt-1">
                      -{formatMoney(goldSummary.totalSoldGoldPurchaseCostXaf)} FCFA
                    </div>
                    <div className="text-[11px] text-amber-800/80 mt-0.5">
                      {goldSummary.soldPurchases.length} lot(s) d&apos;or acheté(s) et vendu(s)
                    </div>
                  </div>

                  <div
                    className={`p-3.5 rounded-xl border ${
                      goldSummary.goldProfitXaf >= 0
                        ? 'bg-[#192A24] text-white border-[#192A24]'
                        : 'bg-red-50 text-red-900 border-red-200'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        goldSummary.goldProfitXaf >= 0 ? 'text-[#F2BD45]' : 'text-red-700'
                      }`}
                    >
                      Bénéfice Or
                    </div>
                    <div className="text-lg font-black font-mono mt-1">
                      {goldSummary.goldProfitXaf > 0 ? '+' : ''}
                      {formatMoney(goldSummary.goldProfitXaf)} FCFA
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        goldSummary.goldProfitXaf >= 0 ? 'text-white/70' : 'text-red-700/80'
                      }`}
                    >
                      Vente devise or − Achat or vendu
                    </div>
                  </div>
                </div>

                {goldSummary.goldCurrencySales.length === 0 &&
                  goldSummary.soldPurchases.length > 0 && (() => {
                    const goldCurEntries = Object.entries(store.goldCurrencyBalances).filter(
                      ([, bal]) => Math.abs(bal) > 0.001
                    );
                    const pendingGoldReceivableUsd = store.saleRecords.reduce(
                      (sum, s) => sum + (s.balanceRemainingUsd || 0),
                      0
                    );
                    return (
                      <div className="mx-4 my-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                        <div className="font-black text-amber-900">
                          Pourquoi ce résultat est-il négatif ({formatMoney(goldSummary.goldProfitXaf)} FCFA) ?
                        </div>
                        <p className="text-amber-900/90 leading-relaxed">
                          Vous avez vendu pour{' '}
                          <strong>{formatMoney(goldSummary.totalSoldGoldPurchaseCostXaf)} FCFA</strong>{' '}
                          d&apos;or acheté, mais{' '}
                          <strong>aucune opération « Vente devise d’or »</strong> n&apos;est encore enregistrée
                          (0 FCFA de vente de devise d’or encaissé : 0 −{' '}
                          {formatMoney(goldSummary.totalSoldGoldPurchaseCostXaf)} ={' '}
                          {formatMoney(goldSummary.goldProfitXaf)} FCFA).
                        </p>
                        {(goldCurEntries.length > 0 || pendingGoldReceivableUsd > 0.01) && (
                          <p className="text-[11px] font-semibold text-amber-900">
                            {goldCurEntries.length > 0 && (
                              <span>
                                En réserve « Devise d’or » à convertir en FCFA :{' '}
                                {goldCurEntries
                                  .map(([cur, bal]) => `${formatNumber(bal, 2)} ${cur}`)
                                  .join(' · ')}.{' '}
                              </span>
                            )}
                            {pendingGoldReceivableUsd > 0.01 && (
                              <span>
                                Créances ventes d’or en attente : ${formatNumber(pendingGoldReceivableUsd, 2)} USD.
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    );
                  })()}

                {/* Deux tableaux détaillés : Ventes de devise d'or & Achats d'or vendus */}
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E8D8BE]">
                  {/* 1. Ventes de devise de l'or vendu */}
                  <div className="flex flex-col">
                    <div className="px-4 py-2.5 bg-[#FAF8F3] border-b border-[#E8D8BE] flex items-center justify-between text-xs font-bold text-[#192A24]">
                      <span>1. Ventes de devise de l&apos;or vendu</span>
                      <span className="font-mono text-emerald-700">
                        +{formatMoney(goldSummary.totalGoldCurrencySaleXaf)} F
                      </span>
                    </div>
                    {goldSummary.goldCurrencySales.length === 0 ? (
                      <div className="p-5 text-center text-xs text-gray-500">
                        Aucune vente de devise d&apos;or enregistrée.
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-[#FAF8F3]/60 border-b border-[#EFE6D5] text-[10px] font-bold uppercase text-[#7D8176]">
                              <th className="py-2 px-3">Date · Détails</th>
                              <th className="py-2 px-3 text-right">Devise</th>
                              <th className="py-2 px-3 text-right">Total FCFA</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {goldSummary.goldCurrencySales.map((m) => {
                              const qty = Math.abs(m.amount || 0);
                              const xaf =
                                m.totalXaf && m.totalXaf > 0
                                  ? m.totalXaf
                                  : Math.round(qty * (m.rate || 0));
                              return (
                                <tr key={m.id} className="hover:bg-emerald-50/30">
                                  <td className="py-2 px-3">
                                    <div className="font-bold text-[#192A24] truncate max-w-[220px]">
                                      {m.contact || 'Client change'}
                                    </div>
                                    <div className="text-[10px] text-gray-500">
                                      {formatDate(m.date)} · @ {formatNumber(m.rate || 0, 2)} F
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-semibold text-[#192A24] whitespace-nowrap">
                                    {formatNumber(qty, 2)} {m.currency}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                                    +{formatMoney(xaf)} F
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* 2. Achats de l'or qui a été vendu */}
                  <div className="flex flex-col">
                    <div className="px-4 py-2.5 bg-[#FAF8F3] border-b border-[#E8D8BE] flex items-center justify-between text-xs font-bold text-[#192A24]">
                      <span>2. Achats de l&apos;or qui a été vendu</span>
                      <span className="font-mono text-amber-800">
                        -{formatMoney(goldSummary.totalSoldGoldPurchaseCostXaf)} F
                      </span>
                    </div>
                    {goldSummary.soldPurchases.length === 0 ? (
                      <div className="p-5 text-center text-xs text-gray-500">
                        Aucun lot d&apos;or acheté vendu pour le moment.
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-[#FAF8F3]/60 border-b border-[#EFE6D5] text-[10px] font-bold uppercase text-[#7D8176]">
                              <th className="py-2 px-3">Date · Réf · Fournisseur</th>
                              <th className="py-2 px-3 text-right">Poids / Carat</th>
                              <th className="py-2 px-3 text-right">Coût FCFA</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {goldSummary.soldPurchases.map((p) => {
                              const weight = p.netWeightGrams ?? p.grossWeightGrams ?? 0;
                              return (
                                <tr key={p.id} className="hover:bg-amber-50/30">
                                  <td className="py-2 px-3">
                                    <div className="font-bold text-[#192A24] truncate max-w-[220px]">
                                      <span className="text-[#D39725] font-mono mr-1">{p.reference}</span>
                                      {p.supplier}
                                    </div>
                                    <div className="text-[10px] text-gray-500">
                                      {formatDate(p.purchasedAt)} · {p.goldCategory}
                                      {p.saleReference ? ` · Vendu (${p.saleReference})` : ''}
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono text-gray-700 whitespace-nowrap">
                                    {weight > 0 ? `${formatNumber(weight, 2)} g` : '—'}
                                    {p.karat ? ` ${p.karat}` : ''}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-bold text-amber-900 whitespace-nowrap">
                                    -{formatMoney(p.amount)} F
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </AppPanel>
      )}

      {/* TAB 2: VENTES, ACHATS, PERTES, DÉPENSES */}
      {activeTab === 'breakdown' && canBreakdown && (
        <AppPanel className="space-y-5">
          <SectionHeading
            title="Rapport détaillé : Ventes, Achats, Pertes & Dépenses"
            icon={<TrendingDown size={20} />}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-xs font-bold text-emerald-800 uppercase">Ventes Or</div>
              <div className="text-xl font-black text-emerald-700 mt-1">{formatMoney(totalSalesAmount)} FCFA</div>
              <div className="text-[11px] text-emerald-600 mt-1">{filteredSales.length} transaction(s)</div>
            </div>
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-xs font-bold text-amber-800 uppercase">Achats Or</div>
              <div className="text-xl font-black text-amber-700 mt-1">{formatMoney(totalPurchasesAmount)} FCFA</div>
              <div className="text-[11px] text-amber-600 mt-1">{filteredPurchases.length} transaction(s)</div>
            </div>
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200">
              <div className="text-xs font-bold text-rose-800 uppercase">Pertes / Écarts</div>
              <div className="text-xl font-black text-rose-700 mt-1">{formatMoney(lossesTotal)} FCFA</div>
              <div className="text-[11px] text-rose-600 mt-1">
                Fonte mesurée : {formatNumber(meltingLossSummary.weightGrams, 2)} g · estimée{' '}
                {formatMoney(Math.round(meltingLossSummary.amountXaf))} FCFA · écarts saisis{' '}
                {formatMoney(operationLossesTotal)} FCFA
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-bold text-slate-700 uppercase">Dépenses / Charges</div>
              <div className="text-xl font-black text-slate-800 mt-1">{formatMoney(operatingExpensesTotal)} FCFA</div>
              <div className="text-[11px] text-slate-500 mt-1">Frais généraux & fonctionnement</div>
            </div>
          </div>
        </AppPanel>
      )}

      {/* TAB 3: ENTRÉES À RECEVOIR & SORTIES À PAYER */}
      {activeTab === 'receivables' && canReceivables && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <AppPanel className="space-y-4">
            <SectionHeading
              title={`Entrées à recevoir (${formatMoney(totalReceivables)} FCFA)`}
              icon={<Clock size={18} className="text-emerald-600" />}
            />
            {pendingReceivables.length === 0 ? (
              <p className="text-xs text-gray-500">Aucune entrée en attente pour les filtres sélectionnés.</p>
            ) : (
              <div className="space-y-2">
                {pendingReceivables.map((item) => (
                  <div key={item.id} className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                          {item.sourceType}
                        </span>
                        <span className="font-bold text-[#192A24] truncate">{item.title}</span>
                      </div>
                      <div className="text-gray-500 mt-0.5">
                        {item.subtitle} · {item.date}
                        {item.dueDate ? ` · Éch. ${item.dueDate}` : ''}
                      </div>
                    </div>
                    <div className="font-black text-emerald-700 shrink-0">+ {formatMoney(item.amount)} FCFA</div>
                  </div>
                ))}
              </div>
            )}
          </AppPanel>

          <AppPanel className="space-y-4">
            <SectionHeading
              title={`Sorties à payer (${formatMoney(totalPayables)} FCFA)`}
              icon={<Clock size={18} className="text-red-600" />}
            />
            {pendingPayables.length === 0 ? (
              <p className="text-xs text-gray-500">Aucune sortie à payer pour les filtres sélectionnés.</p>
            ) : (
              <div className="space-y-2">
                {pendingPayables.map((item) => (
                  <div key={item.id} className="p-3 rounded-xl bg-red-50/60 border border-red-200 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-900 text-[10px] font-bold">
                          {item.sourceType}
                        </span>
                        <span className="font-bold text-[#192A24] truncate">{item.title}</span>
                      </div>
                      <div className="text-gray-500 mt-0.5">
                        {item.subtitle} · {item.date}
                        {item.dueDate ? ` · Éch. ${item.dueDate}` : ''}
                      </div>
                    </div>
                    <div className="font-black text-red-700 shrink-0">- {formatMoney(item.amount)} FCFA</div>
                  </div>
                ))}
              </div>
            )}
          </AppPanel>
        </div>
      )}

      {/* TAB 4: MEILLEURS FOURNISSEURS & CLIENTS */}
      {activeTab === 'rankings' && canRankings && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <AppPanel className="space-y-3">
            <SectionHeading title="Top Fournisseurs (Or)" icon={<Users size={18} />} />
            {topSuppliersGold.length === 0 ? (
              <p className="text-xs text-gray-500">Aucune donnée fournisseur.</p>
            ) : (
              <div className="space-y-2">
                {topSuppliersGold.map((item, idx) => (
                  <div key={item.name} className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E8D8BE] flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-[#192A24]">{idx + 1}. {item.name}</div>
                      <div className="text-gray-500">{item.grams.toFixed(2)} g · {item.count} achat(s)</div>
                    </div>
                    <div className="font-black text-[#192A24]">{formatMoney(item.totalFcfa)} FCFA</div>
                  </div>
                ))}
              </div>
            )}
          </AppPanel>

          <AppPanel className="space-y-3">
            <SectionHeading title="Top Clients (Or)" icon={<Users size={18} />} />
            {topClientsGold.length === 0 ? (
              <p className="text-xs text-gray-500">Aucune donnée client Or.</p>
            ) : (
              <div className="space-y-2">
                {topClientsGold.map((item, idx) => (
                  <div key={item.name} className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E8D8BE] flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-[#192A24]">{idx + 1}. {item.name}</div>
                      <div className="text-gray-500">{item.grams.toFixed(2)} g · {item.count} vente(s)</div>
                    </div>
                    <div className="font-black text-emerald-700">{formatMoney(item.totalFcfa)} FCFA</div>
                  </div>
                ))}
              </div>
            )}
          </AppPanel>

          <AppPanel className="space-y-3">
            <SectionHeading title="Top Clients (Devises)" icon={<Users size={18} />} />
            {topClientsCurrency.length === 0 ? (
              <p className="text-xs text-gray-500">Aucune donnée client Devises.</p>
            ) : (
              <div className="space-y-2">
                {topClientsCurrency.map((item, idx) => (
                  <div key={item.name} className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E8D8BE] flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-[#192A24]">{idx + 1}. {item.name}</div>
                      <div className="text-gray-500">{item.count} opération(s) de change</div>
                    </div>
                    <div className="font-black text-blue-700">{formatMoney(item.totalFcfa)} FCFA</div>
                  </div>
                ))}
              </div>
            )}
          </AppPanel>
        </div>
      )}

      {/* TAB 5: GRAND LIVRE + WHATSAPP */}
      {activeTab === 'ledger' && canLedger && (
        <AppPanel padding="p-0" className="overflow-hidden">
          <div className="p-5 border-b border-[#E8D8BE] flex items-center justify-between">
            <SectionHeading title="Grand livre des opérations" />
            <span className="text-xs text-gray-500 font-bold">
              {filteredOperations.length} écritures filtrées
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF8F3] border-b border-[#E8D8BE] text-[11px] font-bold text-[#7D8176] uppercase tracking-wider">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Libellé / Nature</th>
                  <th className="py-3 px-4">Tiers / Compte</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Montant (FCFA)</th>
                  <th className="py-3 px-4 text-right">Statut</th>
                  <th className="py-3 px-4 text-right no-print">Notification WhatsApp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredOperations.map((op) => {
                  const matchedContact = findContactForOperation(op.title, op.subtitle);
                  return (
                    <tr key={op.id} className="hover:bg-gray-50/70 transition-colors">
                      <td className="py-3 px-4 text-gray-500">{op.date}</td>
                      <td className="py-3 px-4 font-bold text-[#192A24]">{op.title}</td>
                      <td className="py-3 px-4 text-gray-600">{op.subtitle}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                            op.isIncome
                              ? 'bg-emerald-100 text-emerald-800'
                              : op.isClientTransfer
                              ? 'bg-emerald-100 text-[#008B62] border border-emerald-300'
                              : op.isTransfer
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {op.isIncome
                            ? 'Crédit'
                            : op.isClientTransfer
                            ? 'Virement client'
                            : op.isTransfer
                            ? 'Appro'
                            : 'Débit'}
                        </span>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-black ${
                          op.isIncome
                            ? 'text-emerald-600'
                            : op.isTransfer
                            ? 'text-blue-600'
                            : 'text-[#192A24]'
                        }`}
                      >
                        {op.isIncome ? '+ ' : ''}
                        {formatMoney(op.amount)}
                      </td>
                      <td className="py-3 px-4 text-right text-gray-400">
                        {op.isProcessed ? 'Validé' : 'En attente'}
                      </td>
                      <td className="py-3 px-4 text-right no-print">
                        {matchedContact ? (
                          <button
                            onClick={() =>
                              handleSendWhatsApp(
                                op.id,
                                matchedContact.name,
                                matchedContact.phone,
                                op.title,
                                op.amount,
                                op.date,
                                Boolean(op.isIncome)
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                              lastNotifiedOpId === op.id
                                ? 'bg-emerald-600 text-white'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                            }`}
                          >
                            <MessageCircle size={12} />
                            <span>{lastNotifiedOpId === op.id ? 'Notifié' : 'WhatsApp'}</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-gray-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </AppPanel>
      )}

      {/* Modal Aperçu avant impression du rapport complet */}
      <Modal
        isOpen={showPrintPreview}
        onClose={() => setShowPrintPreview(false)}
        title={selectedContact ? `Relevé de compte · ${selectedContact.name}` : 'Aperçu du rapport avant impression'}
        maxWidth="max-w-5xl"
        printMode={true}
      >
        {(() => {
          const cashFlows = incomeTotal - expensesTotal;
          const accountStatementLines: AccountStatementLine[] = [];
          if (selectedContact) {
            const contactPurchases = store.purchases.filter((purchase) =>
              matchesContact(
                [
                  purchase.supplier,
                  purchase.supplierReference,
                  purchase.supplierPhone,
                  purchase.description,
                ]
                  .filter(Boolean)
                  .join(' ')
              )
            );
            const activePurchases = contactPurchases.filter((purchase) => !purchase.cancelledAt);
            const contactSales = store.saleRecords.filter((sale) =>
              matchesContact(
                [
                  sale.clientName,
                  sale.clientId,
                  sale.clientReference,
                  sale.clientPhone,
                ]
                  .filter(Boolean)
                  .join(' ')
              )
            );
            const contactCurrencyMovements = [
              ...store.currencyStockMovements,
              ...store.goldCurrencyMovements,
            ].filter((movement) => {
              const type = movement.type.toLowerCase();
              return (
                (type.startsWith('achat') || type.startsWith('vente')) &&
                matchesContact(`${movement.contact || ''} ${movement.label} ${movement.referenceId || ''}`)
              );
            });
            const contactLoans = store.loans.filter((loan) =>
              matchesContact(`${loan.partnerName} ${loan.partnerId || ''}`)
            );
            const activePurchaseReferences = new Set(activePurchases.map((purchase) => purchase.reference));
            const isCompensation = (...values: Array<string | undefined>) =>
              /imputation|compensation/i.test(values.filter(Boolean).join(' '));
            const addStatementLine = (line: AccountStatementLine) => {
              if (line.credit > 0 || line.debit > 0) accountStatementLines.push(line);
            };
            const matchesOperationContact = (operation: (typeof store.operations)[number]) =>
              matchesContact(
                [
                  operation.title,
                  operation.subtitle,
                  operation.beneficiary,
                  operation.depositor,
                  operation.notes,
                  operation.reference,
                  operation.clientTransferDetails?.clientName,
                ]
                  .filter(Boolean)
                  .join(' ')
              );
            const goldCurrencyMovementIds = new Set(
              store.goldCurrencyMovements.map((movement) => movement.id)
            );
            const isMirroredCurrencyOperation = (
              operation: (typeof store.operations)[number]
            ) => {
              const operationKind = operation.id.match(/^op-(g?curbuy|g?cursell|g?curpay)-/i)?.[1];
              if (!operationKind) return false;
              const normalizedKind = operationKind.replace(/^g/i, '');
              const isGoldWalletOperation = operationKind.startsWith('g');
              const operationTimestamp = getStatementTimestamp(operation.date, operation.createdAt);

              return contactCurrencyMovements.some((movement) => {
                if (goldCurrencyMovementIds.has(movement.id) !== isGoldWalletOperation) return false;
                const movementType = movement.type.toLowerCase();
                if (normalizedKind === 'curbuy' && !movementType.startsWith('achat')) return false;
                if (normalizedKind === 'cursell' && !movementType.startsWith('vente')) return false;
                if (
                  normalizedKind === 'curpay' &&
                  !movementType.startsWith('achat') &&
                  !movementType.startsWith('vente')
                ) {
                  return false;
                }
                if (operation.reference === movement.id) return true;
                if (normalizedKind === 'curpay') {
                  return Boolean(
                    movement.payments?.some(
                      (payment) =>
                        payment.paidAt === operation.createdAt &&
                        payment.amountXaf === operation.amount &&
                        payment.account === operation.account
                    )
                  );
                }

                const paidXaf = movement.paidXaf ?? (movement.isCredit ? 0 : movement.totalXaf ?? 0);
                const movementTimestamp = getStatementTimestamp(movement.date);
                return (
                  paidXaf === operation.amount &&
                  (operationTimestamp === null ||
                    movementTimestamp === null ||
                    Math.abs(operationTimestamp - movementTimestamp) < 5 * 60 * 1000)
                );
              });
            };
            const isMirroredSourceOperation = (operation: (typeof store.operations)[number]) => {
              const purchaseMirror = contactPurchases.some((purchase) => {
                const originalOperationId = purchase.id.startsWith('purch-')
                  ? `op-${purchase.id.slice('purch-'.length)}`
                  : '';
                return (
                  (originalOperationId && operation.id === originalOperationId) ||
                  operation.id.startsWith(`op-purchpay-${purchase.id}-`) ||
                  (operation.reference === purchase.reference &&
                    operation.title.toLowerCase().includes('achat d'))
                );
              });
              if (purchaseMirror) return true;

              if (isMirroredCurrencyOperation(operation)) return true;

              if (
                contactSales.some((sale) => operation.id.startsWith(`op-salepay-${sale.id}-`))
              ) {
                return true;
              }

              return (
                operation.id.startsWith('op-loanpay-') &&
                contactLoans.some(
                  (loan) =>
                    operation.subtitle?.includes(loan.reference) ||
                    operation.title.includes(loan.partnerName)
                )
              );
            };

            store.operations.filter(matchesOperationContact).forEach((operation) => {
              if (isMirroredSourceOperation(operation)) return;
              const isCredit = Boolean(operation.isIncome && !operation.isTransfer);
              const linkedPurchaseReferences = operation.settledPurchaseReferences || [];
              const allSettledPurchasesAreInStatement =
                linkedPurchaseReferences.length > 0 &&
                linkedPurchaseReferences.every((reference) => activePurchaseReferences.has(reference));
              const debitAmount = isCredit
                ? 0
                : Math.max(
                    0,
                    operation.amount -
                      (allSettledPurchasesAreInStatement
                        ? operation.settledPurchaseAmountXaf || 0
                        : 0)
                  );
              addStatementLine({
                id: operation.id,
                timestamp: getStatementTimestamp(operation.date, operation.createdAt),
                order: 1,
                date: operation.date,
                service: getStatementService(
                  operation.title,
                  operation.subtitle || '',
                  operation.isIncome
                ),
                description: operation.subtitle || operation.title,
                reference: operation.reference || operation.id,
                credit: isCredit ? operation.amount : 0,
                debit: debitAmount,
              });
            });

            activePurchases.forEach((purchase) => {
              addStatementLine({
                id: `purchase-${purchase.id}`,
                timestamp: getStatementTimestamp(purchase.purchasedAt),
                order: 0,
                date: purchase.purchasedAt,
                service: 'Achat d’or',
                description: purchase.description,
                reference: purchase.reference,
                credit: purchase.amount,
                debit: 0,
              });
              purchase.payments.forEach((payment, index) => {
                if (isCompensation(payment.method, payment.account, payment.note)) return;
                addStatementLine({
                  id: `purchase-payment-${purchase.id}-${index}`,
                  timestamp: getStatementTimestamp(payment.paidAt),
                  order: 1,
                  date: payment.paidAt,
                  service: 'Décaissement',
                  description: `Règlement achat d’or${payment.method ? ` · ${payment.method}` : ''}${payment.account ? ` · ${payment.account}` : ''}${payment.note ? ` · ${payment.note}` : ''}`,
                  reference: purchase.reference,
                  credit: 0,
                  debit: payment.amount,
                });
              });
            });

            contactSales.forEach((sale) => {
              const saleRate =
                sale.usdToXafRate && sale.usdToXafRate > 0
                  ? sale.usdToXafRate
                  : store.purchaseFormulaConfig.officialUsdRate || 606.85;
              const grossRevenueXaf =
                sale.grossRevenueXaf ?? Math.round(sale.grossRevenueUsd * saleRate);
              const saleDescription = [
                `Poids brut ${formatNumber(sale.totalGeneralWeightGrams, 2)} g`,
                `${formatNumber(sale.totalPureWeight24kGrams, 2)} g 24K`,
                sale.notes,
              ]
                .filter(Boolean)
                .join(' · ');
              addStatementLine({
                id: `gold-sale-${sale.id}`,
                timestamp: getStatementTimestamp(sale.date, sale.createdAt),
                order: 0,
                date: sale.date,
                service: 'Vente d’or',
                description: saleDescription,
                reference: sale.reference,
                credit: 0,
                debit: grossRevenueXaf,
              });
              sale.charges.forEach((charge, index) => {
                const amountXaf = charge.amountXaf ?? Math.round(charge.amountUsd * saleRate);
                addStatementLine({
                  id: `gold-sale-charge-${sale.id}-${charge.id || index}`,
                  timestamp: getStatementTimestamp(charge.date),
                  order: 1,
                  date: charge.date,
                  service: 'Ajustement vente',
                  description: charge.label,
                  reference: sale.reference,
                  credit: amountXaf,
                  debit: 0,
                });
              });
              sale.advances.forEach((advance, index) => {
                if (isCompensation(advance.account, advance.label, advance.note)) return;
                const amountXaf =
                  advance.amountXaf ?? Math.round(advance.amountUsd * saleRate);
                addStatementLine({
                  id: `gold-sale-advance-${sale.id}-${advance.id || index}`,
                  timestamp: getStatementTimestamp(advance.date),
                  order: 1,
                  date: advance.date,
                  service: 'Encaissement',
                  description: `${advance.label}${advance.account ? ` · ${advance.account}` : ''}${advance.note ? ` · ${advance.note}` : ''}`,
                  reference: sale.reference,
                  credit: amountXaf,
                  debit: 0,
                });
              });
            });

            contactCurrencyMovements.forEach((movement) => {
              const isPurchase = movement.type.toLowerCase().startsWith('achat');
              const isGoldCurrency = movement.type.toLowerCase().includes('or');
              const totalXaf =
                movement.totalXaf ??
                Math.round(Math.abs(movement.amount) * (movement.rate || 0));
              addStatementLine({
                id: `currency-movement-${movement.id}`,
                timestamp: getStatementTimestamp(movement.date),
                order: 0,
                date: movement.date,
                service: isPurchase
                  ? isGoldCurrency
                    ? 'Achat devise d’or'
                    : 'Achat de devise'
                  : isGoldCurrency
                    ? 'Vente devise d’or'
                    : 'Vente de devise',
                description: [
                  `${formatNumber(Math.abs(movement.amount), 2)} ${movement.currency}`,
                  movement.rate ? `Cours ${formatNumber(movement.rate, 2)}` : '',
                  movement.label,
                ]
                  .filter(Boolean)
                  .join(' · '),
                reference: movement.referenceId || movement.id,
                credit: isPurchase ? totalXaf : 0,
                debit: isPurchase ? 0 : totalXaf,
              });

              if (movement.payments?.length) {
                movement.payments.forEach((payment, index) => {
                  if (isCompensation(payment.account, payment.note)) return;
                  addStatementLine({
                    id: `currency-payment-${movement.id}-${payment.id || index}`,
                    timestamp: getStatementTimestamp(payment.paidAt),
                    order: 1,
                    date: payment.paidAt,
                    service: isPurchase ? 'Décaissement' : 'Encaissement',
                    description: `${isPurchase ? 'Règlement achat' : 'Règlement vente'} devise · ${movement.currency}${payment.account ? ` · ${payment.account}` : ''}${payment.note ? ` · ${payment.note}` : ''}`,
                    reference: movement.referenceId || movement.id,
                    credit: isPurchase ? 0 : payment.amountXaf,
                    debit: isPurchase ? payment.amountXaf : 0,
                  });
                });
              } else {
                const paidXaf =
                  movement.paidXaf ?? (movement.isCredit ? 0 : totalXaf);
                if (paidXaf > 0 && !isCompensation(movement.account, movement.label)) {
                  addStatementLine({
                    id: `currency-payment-${movement.id}-legacy`,
                    timestamp: getStatementTimestamp(movement.date),
                    order: 1,
                    date: movement.date,
                    service: isPurchase ? 'Décaissement' : 'Encaissement',
                    description: `Règlement ${isPurchase ? 'achat' : 'vente'} devise · ${movement.currency}${movement.account ? ` · ${movement.account}` : ''}`,
                    reference: movement.referenceId || movement.id,
                    credit: isPurchase ? 0 : paidXaf,
                    debit: isPurchase ? paidXaf : 0,
                  });
                }
              }
            });

            contactLoans.forEach((loan) => {
              const companyBorrows = loan.direction === 'companyBorrows';
              addStatementLine({
                id: `loan-${loan.id}`,
                timestamp: getStatementTimestamp(loan.createdAt),
                order: 0,
                date: loan.createdAt,
                service: companyBorrows ? 'Emprunt reçu' : 'Prêt accordé',
                description: loan.note || loan.reference,
                reference: loan.reference,
                credit: companyBorrows ? loan.principalXaf : 0,
                debit: companyBorrows ? 0 : loan.principalXaf,
              });
              loan.repayments.forEach((repayment, index) => {
                if (isCompensation(repayment.note)) return;
                addStatementLine({
                  id: `loan-repayment-${loan.id}-${repayment.id || index}`,
                  timestamp: getStatementTimestamp(repayment.paidAt),
                  order: 1,
                  date: repayment.paidAt,
                  service: companyBorrows ? 'Remboursement emprunt' : 'Remboursement prêt',
                  description: repayment.note || loan.reference,
                  reference: loan.reference,
                  credit: companyBorrows ? 0 : repayment.amountXaf,
                  debit: companyBorrows ? repayment.amountXaf : 0,
                });
              });
            });
          }

          const operationLines: AccountStatementLine[] = filteredOperations.map((operation) => {
            const isCredit = Boolean(operation.isIncome && !operation.isTransfer);
            return {
              id: operation.id,
              timestamp: getStatementTimestamp(operation.date, operation.createdAt),
              date: operation.date,
              service: operation.title,
              description: operation.subtitle || operation.title,
              reference: operation.reference || operation.id,
              credit: isCredit ? operation.amount : 0,
              debit: isCredit ? 0 : operation.amount,
            };
          });
          const allLines = selectedContact ? accountStatementLines : operationLines;
          const startTimestamp = startDate
            ? new Date(`${startDate}T00:00:00`).getTime()
            : null;
          const endTimestamp = endDate
            ? new Date(`${endDate}T23:59:59.999`).getTime()
            : null;
          const reportLines = allLines
            .filter((line) => {
              if (line.timestamp === null) return true;
              if (startTimestamp !== null && line.timestamp < startTimestamp) return false;
              if (endTimestamp !== null && line.timestamp > endTimestamp) return false;
              return true;
            })
            .sort((a, b) => {
              const timestampDifference = (a.timestamp ?? 0) - (b.timestamp ?? 0);
              return timestampDifference || (a.order ?? 1) - (b.order ?? 1) || a.id.localeCompare(b.id);
            });
          const openingBalance =
            selectedContact && startTimestamp !== null
              ? allLines.reduce((balance, line) => {
                  if (line.timestamp === null || line.timestamp >= startTimestamp) return balance;
                  return balance + line.credit - line.debit;
                }, 0)
              : 0;
          const statementCreditTotal = reportLines.reduce((sum, line) => sum + line.credit, 0);
          const statementDebitTotal = reportLines.reduce((sum, line) => sum + line.debit, 0);
          let runningBalance = openingBalance;
          const reportLinesWithBalance = reportLines.map((line) => {
            runningBalance += line.credit - line.debit;
            return { ...line, runningBalance };
          });
          const closingBalance = runningBalance;
          const statementStartDate = startDate
            ? formatDate(new Date(`${startDate}T00:00:00`))
            : 'Depuis le début';
          const statementEndDate = endDate
            ? formatDate(new Date(`${endDate}T00:00:00`))
            : formatDate(new Date());

          return (
            <div className="space-y-6 text-[#192A24]">
              {/* Barre d'action non imprimée */}
              <div className="no-print flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#FAF8F3] border border-[#E8D8BE]">
                <div className="flex items-center gap-2 text-xs font-bold text-[#555B54]">
                  <Eye size={15} className="text-[#D39725]" />
                  <span>
                    {selectedContact
                      ? `Relevé de ${selectedContact.name} · ${reportLines.length} opération(s)`
                      : `Aperçu complet du rapport · ${filteredOperations.length} opération(s) · ${
                          startDate || endDate
                            ? `Période ${startDate || '...'} → ${endDate || '...'}`
                            : 'Toutes dates'
                        }`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPrintPreview(false)}
                    className="px-3.5 py-2 rounded-xl border border-[#E8D8BE] bg-white hover:bg-gray-50 text-xs font-bold text-[#192A24] cursor-pointer"
                  >
                    Fermer
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#192A24] hover:bg-[#253D34] text-white text-xs font-extrabold cursor-pointer shadow-xs"
                  >
                    <Printer size={14} />
                    <span>Imprimer / Enregistrer en PDF</span>
                  </button>
                </div>
              </div>

              {/* Document imprimable */}
              <div className={`report-print-area bg-white p-4 sm:p-6 rounded-2xl border border-[#E8D8BE] print:border-0 print:p-0 space-y-6 ${selectedContact ? 'client-account-statement' : ''}`}>
                {/* En-tête document */}
                <div className="border-b-2 border-[#192A24] pb-4">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#AA6B0B]">
                      CAMS GOLD · D’OR &amp; CHANGE
                    </div>
                    <h2 className="text-xl font-black text-[#192A24] mt-0.5">
                      {selectedContact ? 'Relevé de compte' : 'Rapport Financier & Opérationnel d’Activité'}
                    </h2>
                    <p className="text-xs text-[#555B54] mt-1">
                      {selectedContact
                        ? <strong>{selectedContact.name}</strong>
                        : <>Filtres actifs : Type <strong>{opType}</strong> · Paiement <strong>{paymentMode}</strong></>}
                    </p>
                  </div>
                </div>

                {selectedContact ? (
                  <div className="space-y-0">
                    <h3 className="bg-[#1B574E] text-white px-3 py-1.5 text-xs font-black">
                      Détail du compte
                    </h3>
                    <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-[11px] border border-[#9FB0AE] p-3">
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Numéro de compte</span>
                        <span className="font-mono">{selectedContact.reference || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Agence</span>
                        <span>CAMS GOLD</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Type de compte</span>
                        <span>COURANT</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Devise</span>
                        <span>FCFA</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Total Crédit</span>
                        <span className="font-mono font-bold">{formatMoney(statementCreditTotal)} FCFA</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Solde d’ouverture</span>
                        <span className="font-mono font-bold">{formatMoney(openingBalance)} FCFA</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Total Débit</span>
                        <span className="font-mono font-bold">{formatMoney(statementDebitTotal)} FCFA</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Solde de clôture</span>
                        <span className="font-mono font-bold">{formatMoney(closingBalance)} FCFA</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Date de début</span>
                        <span>{statementStartDate}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Date de fin</span>
                        <span>{statementEndDate}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-xs border border-[#192A24] p-3">
                  <div className="flex gap-2">
                    <span className="font-bold">Numéro de compte</span>
                    <span className="font-mono">ACTIVITE-GLOBALE</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Agence</span>
                    <span>CAMS GOLD</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Type de compte</span>
                    <span>Rapport opérationnel</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Devise</span>
                    <span>XAF</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Total Crédit</span>
                    <span className="font-mono font-bold">{formatMoney(incomeTotal)} FCFA</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Total Débit</span>
                    <span className="font-mono font-bold">{formatMoney(expensesTotal)} FCFA</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Solde</span>
                    <span className="font-mono font-bold">{formatMoney(cashFlows)} FCFA</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-bold">Date de clôture</span>
                    <span>{new Date().toLocaleString('fr-FR')}</span>
                  </div>
                </div>
                )}

                {/* 2. Créances, Dettes & Volumes */}
                {!selectedContact && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 rounded-xl border border-[#E8D8BE] space-y-1.5">
                    <div className="font-black text-[#192A24] uppercase text-[11px]">
                      2. Mouvements &amp; Soldes Ouverts
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#555B54]">Entrées (Crédits hors virements) :</span>
                      <strong className="text-emerald-700">+{formatMoney(incomeTotal)} FCFA</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#555B54]">Sorties (Débits hors appros) :</span>
                      <strong className="text-amber-800">-{formatMoney(expensesTotal)} FCFA</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#555B54]">Approvisionnements &amp; Virements :</span>
                      <strong>{formatMoney(transfersTotal)} FCFA</strong>
                    </div>
                    <div className="flex justify-between border-t border-[#F3EBDC] pt-1">
                      <span className="text-[#555B54]">Créances à recevoir ({pendingReceivables.length}) :</span>
                      <strong className="text-emerald-700">{formatMoney(totalReceivables)} FCFA</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#555B54]">Dettes à régler ({pendingPayables.length}) :</span>
                      <strong className="text-rose-700">{formatMoney(totalPayables)} FCFA</strong>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-[#E8D8BE] space-y-1.5">
                    <div className="font-black text-[#192A24] uppercase text-[11px]">
                      3. Top Fournisseurs &amp; Clients Or
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] font-bold text-[#7D8176] mb-1">Fournisseurs</div>
                        {topSuppliersGold.slice(0, 4).map((sup, idx) => (
                          <div key={sup.name} className="flex justify-between text-[11px] truncate">
                            <span>{idx + 1}. {sup.name}</span>
                            <strong>{formatMoney(sup.totalFcfa)}</strong>
                          </div>
                        ))}
                        {topSuppliersGold.length === 0 && (
                          <div className="text-[11px] text-gray-400">Aucun achat sur la période</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[10px] font-bold text-[#7D8176] mb-1">Clients</div>
                        {topClientsGold.slice(0, 4).map((cli, idx) => (
                          <div key={cli.name} className="flex justify-between text-[11px] truncate">
                            <span>{idx + 1}. {cli.name}</span>
                            <strong>{formatMoney(cli.totalFcfa)}</strong>
                          </div>
                        ))}
                        {topClientsGold.length === 0 && (
                          <div className="text-[11px] text-gray-400">Aucune vente sur la période</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                )}

                {/* 4. Relevé des opérations */}
                <div className="space-y-2">
                  <h3 className="bg-[#192A24] text-white px-3 py-2 text-xs font-black uppercase tracking-wider">
                    {selectedContact
                      ? `Relevé de compte · ${reportLines.length} opération(s)`
                      : `4. Relevé des opérations (${filteredOperations.length})`}
                  </h3>
                  {reportLines.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-500 border border-[#192A24]">
                      Aucune opération enregistrée pour les critères sélectionnés.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-[11px] border border-[#192A24]">
                      <thead>
                        <tr className="bg-[#DDEAE8] text-[#192A24]">
                          <th className="border border-[#9FB0AE] py-2 px-2">Date</th>
                          <th className="border border-[#9FB0AE] py-2 px-2">Service</th>
                          <th className="border border-[#9FB0AE] py-2 px-2">Description</th>
                          <th className="border border-[#9FB0AE] py-2 px-2">Numéro de référence</th>
                          <th className="border border-[#9FB0AE] py-2 px-2 text-right">Crédit</th>
                          <th className="border border-[#9FB0AE] py-2 px-2 text-right">Débit</th>
                          <th className="border border-[#9FB0AE] py-2 px-2 text-right">Solde</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reportLinesWithBalance.map((line) => (
                          <tr key={line.id} className="odd:bg-white even:bg-[#F2F7F6]">
                            <td className="border border-[#9FB0AE] py-1.5 px-2 whitespace-nowrap">
                              {line.timestamp !== null
                                ? new Date(line.timestamp).toLocaleString('fr-FR')
                                : line.date}
                            </td>
                            <td className="border border-[#9FB0AE] py-1.5 px-2 font-bold uppercase">
                              {line.service}
                            </td>
                            <td className="border border-[#9FB0AE] py-1.5 px-2">{line.description}</td>
                            <td className="border border-[#9FB0AE] py-1.5 px-2 font-mono break-all">
                              {line.reference}
                            </td>
                            <td className="border border-[#9FB0AE] py-1.5 px-2 text-right font-mono font-bold text-emerald-700">
                              {line.credit > 0 ? formatMoney(line.credit) : ''}
                            </td>
                            <td className="border border-[#9FB0AE] py-1.5 px-2 text-right font-mono font-bold text-red-700">
                              {line.debit > 0 ? formatMoney(line.debit) : ''}
                            </td>
                            <td className={`border border-[#9FB0AE] py-1.5 px-2 text-right font-mono font-bold ${line.runningBalance < 0 ? 'text-red-700' : 'text-[#192A24]'}`}>
                              {formatMoney(line.runningBalance)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="pt-4 border-t border-[#E8D8BE] flex justify-between text-[11px] text-[#7D8176]">
                  <span>Document généré automatiquement par CAMS GOLD</span>
                  <span>Visa / Direction : ________________________</span>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
