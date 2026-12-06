import React, { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Printer, Trash2, X } from 'lucide-react';
import {
  SaleAdvancePayment,
  SaleBarItem,
  SaleChargeItem,
  SaleFixingItem,
  SaleRecord,
} from '../../types';
import {
  computeAveragePurchaseCostPerFineGramXaf,
  computeSaleProfitBreakdown,
  formatMoney,
  formatNumber,
  TROY_OUNCE_IN_GRAMS,
} from '../../utils/goldMath';
import { USD_TO_AED_RATE } from '../../utils/currencyRates';
import { useAppStore } from '../../context/AppContext';

type EditableSaleBar = Omit<SaleBarItem, 'barWeight' | 'sampleWeight' | 'goldPurity'> & {
  barWeight: string;
  sampleWeight: string;
  goldPurity: string;
};

type EditableSaleBarField = 'srNo' | 'barRef' | 'barWeight' | 'sampleWeight' | 'goldPurity';

const toEditableBar = (bar: SaleBarItem): EditableSaleBar => ({
  ...bar,
  barWeight: String(bar.barWeight || ''),
  sampleWeight: String(bar.sampleWeight || ''),
  goldPurity: String(bar.goldPurity || ''),
});

const parseCellNumber = (value: string): number | null => {
  if (!value.trim()) return null;
  const parsed = Number(value.trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};

const normalizePurity = (value: number): number => value > 1 ? value / 100 : value;

type EditableSaleFixing = Omit<
  SaleFixingItem,
  'quantityGrams' | 'ounces' | 'pricePerOunceUsd'
> & {
  quantityGrams: string;
  ounces: string;
  pricePerOunceUsd: string;
};

type EditableSaleCharge = Omit<SaleChargeItem, 'amountUsd' | 'amountAed' | 'amountXaf'> & {
  amountUsd: string;
  amountAed: string;
  amountXaf: string;
  rateOrDetails: string;
};

type EditableSaleAdvance = Omit<SaleAdvancePayment, 'amountUsd' | 'amountAed' | 'amountXaf'> & {
  amountUsd: string;
  amountAed: string;
  amountXaf: string;
};

const getSaleFixings = (sale: SaleRecord): SaleFixingItem[] =>
  sale.fixings?.length
    ? sale.fixings
    : [{
        id: `fixing-${sale.id}`,
        date: sale.fixingDate || sale.date,
        quantityGrams: sale.totalPureWeight24kGrams,
        ounces: sale.totalPureOunces,
        pricePerOunceUsd: sale.fixingPricePerOunceUsd,
      }];

const toEditableFixing = (fixing: SaleFixingItem): EditableSaleFixing => ({
  ...fixing,
  quantityGrams: String(fixing.quantityGrams),
  ounces: String(fixing.ounces),
  pricePerOunceUsd: String(fixing.pricePerOunceUsd),
});

const toEditableCharge = (charge: SaleChargeItem): EditableSaleCharge => ({
  ...charge,
  rateOrDetails: charge.rateOrDetails || '',
  amountUsd: String(charge.amountUsd),
  amountAed: String(charge.amountAed ?? charge.amountUsd * USD_TO_AED_RATE),
  amountXaf: String(charge.amountXaf ?? ''),
});

const toEditableAdvance = (advance: SaleAdvancePayment): EditableSaleAdvance => ({
  ...advance,
  amountUsd: String(advance.amountUsd),
  amountAed: String(advance.amountAed ?? advance.amountUsd * USD_TO_AED_RATE),
  amountXaf: String(advance.amountXaf ?? ''),
});

const getSaleResultExpenses = (sale: SaleRecord): SaleChargeItem[] => {
  if (sale.resultExpenses?.length) return sale.resultExpenses;
  const noteMatch = sale.notes?.match(/Frais et dépenses\s*:\s*([0-9\s]+)\s*FCFA/i);
  const noteTotal = noteMatch
    ? Number(noteMatch[1].replace(/\s/g, ''))
    : 0;
  const savedTotal = sale.totalResultExpensesXaf ?? noteTotal;
  if (savedTotal > 0) {
    const usd = sale.usdToXafRate && sale.usdToXafRate > 0
      ? savedTotal / sale.usdToXafRate
      : 0;
    return [{
      id: `result-expense-${sale.id}`,
      date: sale.date,
      type: 'other',
      label: 'FRAIS / DÉPENSES',
      rateOrDetails: 'Saisi au tableau 4',
      amountUsd: usd,
      amountAed: usd * USD_TO_AED_RATE,
      amountXaf: savedTotal,
      currency: 'USD',
    }];
  }
  return [];
};

interface DubaiSettlementSheetProps {
  sale: SaleRecord;
  onPrint?: () => void;
  onAddAdvance?: (sale: SaleRecord) => void;
  onSaveBars?: (saleId: string, bars: SaleBarItem[]) => SaleRecord;
  onSaveFixings?: (saleId: string, fixings: SaleFixingItem[]) => SaleRecord;
  onSaveSettlementLines?: (
    saleId: string,
    updates: Partial<Pick<SaleRecord, 'charges' | 'advances' | 'resultExpenses' | 'extraRevenueXaf'>>
  ) => SaleRecord;
  onSavePurchaseCost?: (saleId: string, purchaseCostXaf?: number) => SaleRecord;
  showPrintButton?: boolean;
}

export const DubaiSettlementSheet: React.FC<DubaiSettlementSheetProps> = ({
  sale,
  onPrint,
  onAddAdvance,
  onSaveBars,
  onSaveFixings,
  onSaveSettlementLines,
  onSavePurchaseCost,
  showPrintButton = true,
}) => {
  const store = useAppStore();
  const [isEditingBars, setIsEditingBars] = useState(false);
  const [isEditingFixings, setIsEditingFixings] = useState(false);
  const [isEditingCashRows, setIsEditingCashRows] = useState(false);
  const [isEditingResultRows, setIsEditingResultRows] = useState(false);
  const [isEditingPurchaseCost, setIsEditingPurchaseCost] = useState(false);
  const [editablePurchaseCost, setEditablePurchaseCost] = useState('');
  const [editableExtraRevenueXaf, setEditableExtraRevenueXaf] = useState('');
  const [editableBars, setEditableBars] = useState<EditableSaleBar[]>(() =>
    sale.bars.map(toEditableBar)
  );
  const [editableFixings, setEditableFixings] = useState<EditableSaleFixing[]>(() =>
    getSaleFixings(sale).map(toEditableFixing)
  );
  const [editableCharges, setEditableCharges] = useState<EditableSaleCharge[]>(() =>
    sale.charges.map(toEditableCharge)
  );
  const [editableAdvances, setEditableAdvances] = useState<EditableSaleAdvance[]>(() =>
    sale.advances.map(toEditableAdvance)
  );
  const [editableResultExpenses, setEditableResultExpenses] = useState<EditableSaleCharge[]>(() =>
    getSaleResultExpenses(sale).map(toEditableCharge)
  );
  const [editError, setEditError] = useState<string | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);

  useEffect(() => {
    setEditableBars(sale.bars.map(toEditableBar));
  }, [sale.id, sale.bars]);

  useEffect(() => {
    setEditableFixings(getSaleFixings(sale).map(toEditableFixing));
  }, [sale.id, sale.fixings, sale.fixingDate, sale.fixingPricePerOunceUsd]);

  useEffect(() => {
    setEditableCharges(sale.charges.map(toEditableCharge));
    setEditableAdvances(sale.advances.map(toEditableAdvance));
    setIsEditingCashRows(false);
  }, [sale.id, sale.charges, sale.advances]);

  useEffect(() => {
    setEditableResultExpenses(getSaleResultExpenses(sale).map(toEditableCharge));
    setEditableExtraRevenueXaf(String(sale.extraRevenueXaf ?? ''));
    setIsEditingResultRows(false);
  }, [
    sale.id,
    sale.resultExpenses,
    sale.totalResultExpensesXaf,
    sale.extraRevenueXaf,
  ]);

  useEffect(() => {
    setIsEditingPurchaseCost(false);
    setEditablePurchaseCost(
      typeof sale.purchaseCostXaf === 'number' ? String(sale.purchaseCostXaf) : ''
    );
  }, [sale.id, sale.purchaseCostXaf]);

  const handlePrint = () => {
    if (onPrint) {
      onPrint();
    } else {
      window.print();
    }
  };

  const aedRate = USD_TO_AED_RATE;
  const xafRate = sale.usdToXafRate || 0;
  const parsedBars = editableBars.map((bar) => {
    const barWeight = parseCellNumber(bar.barWeight) ?? 0;
    const sampleWeight = parseCellNumber(bar.sampleWeight) ?? 0;
    const rawPurity = parseCellNumber(bar.goldPurity) ?? 0;
    const goldPurity = normalizePurity(rawPurity);
    const carat = parseFloat((goldPurity * 24).toFixed(2));
    const pureWeightGrams = parseFloat((((barWeight + sampleWeight) / 24) * carat).toFixed(3));
    return {
      ...bar,
      barWeight,
      sampleWeight,
      goldPurity,
      carat,
      pureWeightGrams,
      ounces: parseFloat((pureWeightGrams / TROY_OUNCE_IN_GRAMS).toFixed(3)),
    } satisfies SaleBarItem;
  });
  const displayedBars = isEditingBars ? parsedBars : sale.bars;
  const displayedTotalWeight = displayedBars.reduce((sum, bar) => sum + bar.barWeight, 0);
  const displayedSampleWeight = displayedBars.reduce((sum, bar) => sum + bar.sampleWeight, 0);
  const displayedPureWeight = displayedBars.reduce((sum, bar) => sum + bar.pureWeightGrams, 0);
  const displayedPureOunces = displayedPureWeight / TROY_OUNCE_IN_GRAMS;
  const dubaiBarsOnly = displayedBars.filter(
    (bar) => !bar.barRef.toUpperCase().includes('APRÈS FONTE')
  );
  const displayedDubaiTotalWithSample = dubaiBarsOnly.reduce(
    (sum, bar) => sum + (bar.barWeight || 0) + (bar.sampleWeight || 0),
    0
  );
  const postMeltRow = displayedBars.find((bar) =>
    bar.barRef.toUpperCase().includes('APRÈS FONTE')
  );
  const explicitPostMeltNetWeight = postMeltRow
    ? postMeltRow.barWeight || 0
    : sale.postMeltWeightGrams && sale.postMeltWeightGrams > 0
      ? sale.postMeltWeightGrams
      : 0;
  const explicitPostMeltSampleWeight = postMeltRow
    ? postMeltRow.sampleWeight || 0
    : sale.postMeltSampleWeightGrams && sale.postMeltSampleWeightGrams > 0
      ? sale.postMeltSampleWeightGrams
      : 0;
  const explicitPostMeltTotalWithSample =
    explicitPostMeltNetWeight + explicitPostMeltSampleWeight;
  const dubaiWeightLoss =
    explicitPostMeltTotalWithSample - displayedDubaiTotalWithSample;
  const parsedFixings = editableFixings.map((fixing) => ({
    ...fixing,
    quantityGrams: parseCellNumber(fixing.quantityGrams) ?? 0,
    ounces: parseCellNumber(fixing.ounces) ?? 0,
    pricePerOunceUsd: parseCellNumber(fixing.pricePerOunceUsd) ?? 0,
  }));
  const displayedFixings = isEditingFixings ? parsedFixings : getSaleFixings(sale);
  const displayedRevenueUsd = isEditingFixings
    ? parseFloat(displayedFixings.reduce(
        (total, fixing) => total + fixing.ounces * fixing.pricePerOunceUsd,
        0
      ).toFixed(2))
    : isEditingBars && !sale.fixings?.length
      ? parseFloat((displayedPureOunces * sale.fixingPricePerOunceUsd).toFixed(2))
      : sale.grossRevenueUsd;
  const totalFixingGrams = displayedFixings.reduce((total, fixing) => total + fixing.quantityGrams, 0);
  const totalFixingOunces = displayedFixings.reduce((total, fixing) => total + fixing.ounces, 0);
  const averageFixingPrice = totalFixingOunces > 0
    ? displayedRevenueUsd / totalFixingOunces
    : sale.fixingPricePerOunceUsd;
  const parsedCharges = editableCharges.map((charge) => {
    const enteredUsd = parseCellNumber(charge.amountUsd) ?? 0;
    const enteredAed = parseCellNumber(charge.amountAed) ?? enteredUsd * aedRate;
    const amountUsd = charge.currency === 'AED' ? enteredAed / aedRate : enteredUsd;
    const roundedUsd = parseFloat(amountUsd.toFixed(2));
    return {
      ...charge,
      amountUsd: roundedUsd,
      amountAed: parseFloat((charge.currency === 'AED' ? enteredAed : roundedUsd * aedRate).toFixed(2)),
      amountXaf: parseCellNumber(charge.amountXaf) ?? Math.round(roundedUsd * xafRate),
    };
  });
  const displayedCharges = isEditingCashRows ? parsedCharges : sale.charges.map((charge) => {
    const amountUsd =
      charge.currency === 'USD' || charge.amountAed === undefined
        ? charge.amountUsd
        : charge.amountAed / aedRate;
    const roundedUsd = parseFloat(amountUsd.toFixed(2));
    return {
      ...charge,
      amountUsd: roundedUsd,
      amountAed: parseFloat((roundedUsd * aedRate).toFixed(2)),
    };
  });
  const parsedAdvances = editableAdvances.map((advance) => {
    const enteredUsd = parseCellNumber(advance.amountUsd) ?? 0;
    const enteredAed = parseCellNumber(advance.amountAed) ?? enteredUsd * aedRate;
    const amountUsd = advance.currency === 'AED' ? enteredAed / aedRate : enteredUsd;
    const roundedUsd = parseFloat(amountUsd.toFixed(2));
    return {
      ...advance,
      amountUsd: roundedUsd,
      amountAed: parseFloat((advance.currency === 'AED' ? enteredAed : roundedUsd * aedRate).toFixed(2)),
      amountXaf: parseCellNumber(advance.amountXaf) ?? Math.round(roundedUsd * xafRate),
    };
  });
  const displayedAdvances = isEditingCashRows ? parsedAdvances : sale.advances.map((advance) => {
    const amountUsd =
      advance.currency === 'AED' && advance.amountAed !== undefined
        ? advance.amountAed / aedRate
        : advance.amountUsd;
    const roundedUsd = parseFloat(amountUsd.toFixed(2));
    return {
      ...advance,
      amountUsd: roundedUsd,
      amountAed: parseFloat((roundedUsd * aedRate).toFixed(2)),
    };
  });
  const parsedResultExpenses = editableResultExpenses.map((expense) => {
    const amountXaf =
      parseCellNumber(expense.amountXaf) ??
      Math.round((parseCellNumber(expense.amountUsd) ?? 0) * xafRate);
    const amountUsd = parseCellNumber(expense.amountUsd) ??
      (xafRate > 0 ? amountXaf / xafRate : 0);
    return {
      ...expense,
      amountUsd,
      amountAed: amountUsd * aedRate,
      amountXaf,
    };
  });
  const displayedResultExpenses = isEditingResultRows
    ? parsedResultExpenses
    : sale.resultExpenses ?? [];
  const displayedExtraRevenueXaf = isEditingResultRows
    ? Math.max(0, Math.round(parseCellNumber(editableExtraRevenueXaf) ?? 0))
    : Math.max(0, Math.round(sale.extraRevenueXaf || 0));
  const displayedChargesUsd = displayedCharges.reduce((total, charge) => total + charge.amountUsd, 0);
  const displayedAdvancesUsd = displayedAdvances.reduce((total, advance) => total + advance.amountUsd, 0);
  const displayedWithdrawUsd = parseFloat((displayedChargesUsd + displayedAdvancesUsd).toFixed(2));
  const displayedBalanceUsd = Math.max(0, displayedRevenueUsd - displayedWithdrawUsd);
  const displayedSale = {
    ...sale,
    ...(isEditingBars || isEditingFixings
      ? {
        totalGeneralWeightGrams: displayedTotalWeight,
        totalSampleWeightGrams: displayedSampleWeight,
        totalPureWeight24kGrams: displayedPureWeight,
        totalPureOunces: displayedPureOunces,
      }
      : {}),
    fixingPricePerOunceUsd: averageFixingPrice,
    grossRevenueUsd: displayedRevenueUsd,
    grossRevenueAed: parseFloat((displayedRevenueUsd * aedRate).toFixed(2)),
    charges: displayedCharges,
    totalChargesUsd: parseFloat(displayedChargesUsd.toFixed(2)),
    advances: displayedAdvances,
    totalAdvancesUsd: parseFloat(displayedAdvancesUsd.toFixed(2)),
    totalAdvancesAed: parseFloat((displayedAdvancesUsd * aedRate).toFixed(2)),
    resultExpenses: displayedResultExpenses,
    totalResultExpensesXaf: isEditingResultRows
      ? parsedResultExpenses.reduce((total, expense) => total + (expense.amountXaf ?? 0), 0)
      : sale.totalResultExpensesXaf,
    extraRevenueXaf: displayedExtraRevenueXaf,
    totalWithdrawUsd: displayedWithdrawUsd,
    totalWithdrawAed: parseFloat((displayedWithdrawUsd * aedRate).toFixed(2)),
    balanceRemainingUsd: displayedBalanceUsd,
    balanceRemainingAed: parseFloat((displayedBalanceUsd * aedRate).toFixed(2)),
  };

  // Section 4: Résultat (Bénéfice / Perte)
  const displayedRevenueXaf = isEditingBars || isEditingFixings || !sale.grossRevenueXaf
    ? Math.round(displayedSale.grossRevenueUsd * xafRate)
    : sale.grossRevenueXaf;
  const averageCostPerFineGramXaf = computeAveragePurchaseCostPerFineGramXaf(store.purchases);
  const profitBreakdown = computeSaleProfitBreakdown({
    sale: {
      ...displayedSale,
      grossRevenueXaf: displayedRevenueXaf,
    },
    purchases: store.purchases,
    fallbackUsdToXafRate: xafRate,
    averageCostPerFineGramXaf,
  });
  const chargesXaf = profitBreakdown.chargesXaf;
  const purchaseCostXaf = profitBreakdown.purchaseCostXaf;
  const purchaseCostUsd = xafRate > 0 ? purchaseCostXaf / xafRate : 0;
  const purchaseCostSource = profitBreakdown.purchaseCostSource;
  const netResultXaf = profitBreakdown.netProfitXaf;
  const netResultUsd = xafRate > 0 ? netResultXaf / xafRate : 0;
  const netResultAed = netResultUsd * aedRate;
  const extraRevenueXaf = displayedExtraRevenueXaf;
  const extraRevenueUsd = xafRate > 0 ? extraRevenueXaf / xafRate : 0;
  const totalResultRevenueXaf = profitBreakdown.grossRevenueXaf;
  const marginPercent = totalResultRevenueXaf > 0 ? (netResultXaf / totalResultRevenueXaf) * 100 : 0;
  const isProfitResult = netResultXaf > 0;
  const isLossResult = netResultXaf < 0;

  const handleSavePurchaseCostClick = () => {
    setEditError(null);
    const trimmed = editablePurchaseCost.trim();
    let parsedCost: number | undefined;
    if (trimmed !== '') {
      const parsed = parseCellNumber(trimmed);
      if (parsed === null || parsed < 0) {
        setEditError('Veuillez saisir un coût d’achat valide (en FCFA).');
        return;
      }
      parsedCost = parsed;
    }
    try {
      if (onSavePurchaseCost) {
        onSavePurchaseCost(sale.id, parsedCost);
      } else {
        store.updateSalePurchaseCost(sale.id, parsedCost);
      }
      setIsEditingPurchaseCost(false);
      setEditSuccess('Coût d’achat mis à jour et résultat recalculé.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Erreur lors de la mise à jour du coût.');
    }
  };

  const updateEditableBar = (
    index: number,
    field: EditableSaleBarField,
    value: string
  ) => {
    setEditableBars((current) =>
      current.map((bar, rowIndex) =>
        rowIndex === index ? { ...bar, [field]: value } : bar
      )
    );
  };

  const handleAddBar = () => {
    const nextSrNo = String(editableBars.length + 1).padStart(3, '0');
    setEditableBars((current) => [
      ...current,
      {
        id: `bar-${Date.now()}-${Math.random()}`,
        srNo: nextSrNo,
        barRef: '',
        barWeight: '',
        sampleWeight: '',
        goldPurity: '',
        carat: 0,
        pureWeightGrams: 0,
        ounces: 0,
      },
    ]);
  };

  const handleSaveBars = () => {
    if (!onSaveBars) return;
    setEditError(null);
    setEditSuccess(null);
    const hasInvalidCell = editableBars.some((bar) => {
      const weight = parseCellNumber(bar.barWeight);
      const sample = parseCellNumber(bar.sampleWeight);
      const purity = parseCellNumber(bar.goldPurity);
      const normalizedPurity = purity === null ? null : normalizePurity(purity);
      return weight === null || weight <= 0 ||
        (sample !== null && sample < 0) ||
        normalizedPurity === null || normalizedPurity <= 0 || normalizedPurity > 1;
    });
    if (hasInvalidCell) {
      setEditError('Chaque ligne doit avoir un poids positif, un échantillon valide et une pureté entre 0 et 1 (ou en %).');
      return;
    }

    try {
      const bars = parsedBars.map((bar) => ({
        ...bar,
        srNo: bar.srNo.trim(),
        barRef: bar.barRef.trim(),
      }));
      onSaveBars(sale.id, bars);
      setIsEditingBars(false);
      setEditError(null);
      setEditSuccess('Les modifications du bordereau ont été enregistrées.');
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCancelEdit = () => {
    setEditableBars(sale.bars.map(toEditableBar));
    setIsEditingBars(false);
    setEditError(null);
    setEditSuccess(null);
  };

  const updateEditableFixing = (
    index: number,
    field: keyof EditableSaleFixing,
    value: string
  ) => {
    setEditableFixings((current) =>
      current.map((fixing, rowIndex) =>
        rowIndex === index ? { ...fixing, [field]: value } : fixing
      )
    );
  };

  const handleAddFixing = () => {
    setEditableFixings((current) => [
      ...current,
      {
        id: `fixing-${Date.now()}-${Math.random()}`,
        date: sale.date,
        quantityGrams: '',
        ounces: '',
        pricePerOunceUsd: String(sale.fixingPricePerOunceUsd || ''),
      },
    ]);
  };

  const handleSaveFixings = () => {
    if (!onSaveFixings) return;
    setEditError(null);
    setEditSuccess(null);
    const hasInvalidCell = editableFixings.some((fixing) => {
      const quantityGrams = parseCellNumber(fixing.quantityGrams);
      const ounces = parseCellNumber(fixing.ounces);
      const price = parseCellNumber(fixing.pricePerOunceUsd);
      return !fixing.date.trim() ||
        quantityGrams === null || quantityGrams < 0 ||
        ounces === null || ounces < 0 ||
        price === null || price <= 0;
    });
    if (editableFixings.length === 0 || hasInvalidCell) {
      setEditError('Chaque ligne doit avoir une date, des quantités valides et un prix par once supérieur à zéro.');
      return;
    }

    try {
      const fixings = parsedFixings.map((fixing) => ({
        ...fixing,
        date: fixing.date.trim(),
      }));
      onSaveFixings(sale.id, fixings);
      setIsEditingFixings(false);
      setEditSuccess('Les lignes de fixing ont été enregistrées.');
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCancelFixingsEdit = () => {
    setEditableFixings(getSaleFixings(sale).map(toEditableFixing));
    setIsEditingFixings(false);
    setEditError(null);
    setEditSuccess(null);
  };

  const updateEditableCharge = (
    index: number,
    field: 'date' | 'label' | 'rateOrDetails' | 'amountUsd' | 'amountAed',
    value: string
  ) => {
    setEditableCharges((current) =>
      current.map((charge, rowIndex) => {
        if (rowIndex !== index) return charge;
        const next = { ...charge, [field]: value };
        if (field === 'amountUsd') {
          const usd = parseCellNumber(value);
          next.currency = 'USD';
          next.amountAed = usd === null ? '' : (usd * aedRate).toFixed(2);
          next.amountXaf = usd === null || xafRate <= 0 ? '' : String(Math.round(usd * xafRate));
        } else if (field === 'amountAed') {
          const aed = parseCellNumber(value);
          next.currency = 'AED';
          next.amountUsd = aed === null ? '' : (aed / aedRate).toFixed(2);
          next.amountXaf = aed === null || xafRate <= 0
            ? ''
            : String(Math.round((aed / aedRate) * xafRate));
        }
        return next;
      })
    );
  };

  const updateEditableAdvance = (
    index: number,
    field: 'date' | 'label' | 'note' | 'amountUsd' | 'amountAed',
    value: string
  ) => {
    setEditableAdvances((current) =>
      current.map((advance, rowIndex) => {
        if (rowIndex !== index) return advance;
        const next = { ...advance, [field]: value };
        if (field === 'amountUsd') {
          const usd = parseCellNumber(value);
          next.currency = 'USD';
          next.amountAed = usd === null ? '' : (usd * aedRate).toFixed(2);
          next.amountXaf = usd === null || xafRate <= 0 ? '' : String(Math.round(usd * xafRate));
        } else if (field === 'amountAed') {
          const aed = parseCellNumber(value);
          next.currency = 'AED';
          next.amountUsd = aed === null ? '' : (aed / aedRate).toFixed(2);
          next.amountXaf = aed === null || xafRate <= 0
            ? ''
            : String(Math.round((aed / aedRate) * xafRate));
        }
        return next;
      })
    );
  };

  const handleStartCashRowsEdit = () => {
    setEditableCharges(sale.charges.map(toEditableCharge));
    setEditableAdvances(sale.advances.map(toEditableAdvance));
    setIsEditingCashRows(true);
    setEditError(null);
    setEditSuccess(null);
  };

  const handleAddEditableCharge = () => {
    setEditableCharges((current) => [
      ...current,
      {
        id: `charge-${Date.now()}-${Math.random()}`,
        date: sale.date,
        type: 'other',
        label: '',
        rateOrDetails: '',
        amountUsd: '',
        amountAed: '',
        amountXaf: '',
        currency: 'USD',
      },
    ]);
  };

  const handleAddEditableAdvance = () => {
    setEditableAdvances((current) => [
      ...current,
      {
        id: `advance-${Date.now()}-${Math.random()}`,
        date: sale.date,
        label: '',
        note: '',
        amountUsd: '',
        amountAed: '',
        amountXaf: '',
        currency: 'USD',
      },
    ]);
  };

  const handleSaveCashRows = () => {
    setEditError(null);
    setEditSuccess(null);
    const hasInvalidAmount = [...editableCharges, ...editableAdvances].some((row) => {
      const usd = parseCellNumber(row.amountUsd);
      const aed = parseCellNumber(row.amountAed);
      return (row.amountUsd.trim() !== '' && (usd === null || usd < 0)) ||
        (row.amountAed.trim() !== '' && (aed === null || aed < 0));
    });
    if (hasInvalidAmount) {
      setEditError('Les montants des frais et acomptes doivent être positifs ou nuls.');
      return;
    }

    try {
      const charges: SaleChargeItem[] = editableCharges.map((charge) => {
        const amountUsd = charge.currency === 'AED'
          ? (parseCellNumber(charge.amountAed) ?? 0) / aedRate
          : parseCellNumber(charge.amountUsd) ?? 0;
        const amountAed = charge.currency === 'AED'
          ? parseCellNumber(charge.amountAed) ?? 0
          : amountUsd * aedRate;
        const enteredXaf = parseCellNumber(charge.amountXaf);
        return {
          ...charge,
          date: charge.date.trim() || sale.date,
          label: charge.label.trim() || 'FRAIS / DÉPENSES',
          rateOrDetails: charge.rateOrDetails.trim() || undefined,
          amountUsd: parseFloat(amountUsd.toFixed(2)),
          amountAed: parseFloat(amountAed.toFixed(2)),
          amountXaf: enteredXaf ?? Math.round(amountUsd * xafRate),
        };
      });
      const advances: SaleAdvancePayment[] = editableAdvances.map((advance) => {
        const amountUsd = advance.currency === 'AED'
          ? (parseCellNumber(advance.amountAed) ?? 0) / aedRate
          : parseCellNumber(advance.amountUsd) ?? 0;
        const amountAed = advance.currency === 'AED'
          ? parseCellNumber(advance.amountAed) ?? 0
          : amountUsd * aedRate;
        const enteredXaf = parseCellNumber(advance.amountXaf);
        return {
          ...advance,
          date: advance.date.trim() || sale.date,
          label: advance.label.trim() || 'ACOMPTE CLIENT',
          amountUsd: parseFloat(amountUsd.toFixed(2)),
          amountAed: parseFloat(amountAed.toFixed(2)),
          amountXaf: enteredXaf ?? Math.round(amountUsd * xafRate),
        };
      });
      const updatedSale = onSaveSettlementLines
        ? onSaveSettlementLines(sale.id, { charges, advances })
        : store.updateSaleSettlementLines(sale.id, { charges, advances });
      setEditableCharges(updatedSale.charges.map(toEditableCharge));
      setEditableAdvances(updatedSale.advances.map(toEditableAdvance));
      setIsEditingCashRows(false);
      setEditSuccess('Les lignes de frais et d’acomptes ont été enregistrées sur le bordereau.');
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCancelCashRowsEdit = () => {
    setEditableCharges(sale.charges.map(toEditableCharge));
    setEditableAdvances(sale.advances.map(toEditableAdvance));
    setIsEditingCashRows(false);
    setEditError(null);
    setEditSuccess(null);
  };

  const updateEditableResultExpense = (
    index: number,
    field: 'label' | 'rateOrDetails' | 'amountUsd' | 'amountXaf',
    value: string
  ) => {
    setEditableResultExpenses((current) =>
      current.map((expense, rowIndex) => {
        if (rowIndex !== index) return expense;
        const next = { ...expense, [field]: value };
        if (field === 'amountUsd') {
          const usd = parseCellNumber(value);
          next.amountXaf = usd === null || xafRate <= 0 ? '' : String(Math.round(usd * xafRate));
        } else if (field === 'amountXaf') {
          const xaf = parseCellNumber(value);
          next.amountUsd = xaf === null || xafRate <= 0 ? '' : (xaf / xafRate).toFixed(2);
        }
        return next;
      })
    );
  };

  const handleStartResultRowsEdit = () => {
    setEditableResultExpenses(getSaleResultExpenses(sale).map(toEditableCharge));
    setEditableExtraRevenueXaf(String(sale.extraRevenueXaf ?? ''));
    setIsEditingResultRows(true);
    setEditError(null);
    setEditSuccess(null);
  };

  const handleAddResultExpense = () => {
    setEditableResultExpenses((current) => [
      ...current,
      {
        id: `result-expense-${Date.now()}-${Math.random()}`,
        date: sale.date,
        type: 'other',
        label: '',
        rateOrDetails: '',
        amountUsd: '',
        amountAed: '',
        amountXaf: '',
        currency: 'USD',
      },
    ]);
  };

  const handleSaveResultRows = () => {
    setEditError(null);
    setEditSuccess(null);
    const invalidAmount = editableResultExpenses.some((expense) => {
      const usd = parseCellNumber(expense.amountUsd);
      const xaf = parseCellNumber(expense.amountXaf);
      return (expense.amountUsd.trim() !== '' && (usd === null || usd < 0)) ||
        (expense.amountXaf.trim() !== '' && (xaf === null || xaf < 0));
    });
    const extraRevenueXaf = parseCellNumber(editableExtraRevenueXaf);
    if (
      invalidAmount ||
      (editableExtraRevenueXaf.trim() !== '' &&
        (extraRevenueXaf === null || extraRevenueXaf < 0))
    ) {
      setEditError('Les montants du résultat doivent être positifs ou nuls.');
      return;
    }

    try {
      const resultExpenses: SaleChargeItem[] = editableResultExpenses.map((expense) => {
        const amountXaf =
          parseCellNumber(expense.amountXaf) ??
          Math.round((parseCellNumber(expense.amountUsd) ?? 0) * xafRate);
        const amountUsd = xafRate > 0
          ? amountXaf / xafRate
          : parseCellNumber(expense.amountUsd) ?? 0;
        return {
          ...expense,
          date: expense.date || sale.date,
          label: expense.label.trim() || 'FRAIS / DÉPENSES',
          rateOrDetails: expense.rateOrDetails.trim() || undefined,
          amountUsd: parseFloat(amountUsd.toFixed(2)),
          amountAed: parseFloat((amountUsd * aedRate).toFixed(2)),
          amountXaf,
          currency: 'USD',
        };
      });
      const updatedSale = onSaveSettlementLines
        ? onSaveSettlementLines(sale.id, {
            resultExpenses,
            extraRevenueXaf: extraRevenueXaf ?? 0,
          })
        : store.updateSaleSettlementLines(sale.id, {
            resultExpenses,
            extraRevenueXaf: extraRevenueXaf ?? 0,
          });
      setEditableResultExpenses(getSaleResultExpenses(updatedSale).map(toEditableCharge));
      setEditableExtraRevenueXaf(String(updatedSale.extraRevenueXaf ?? ''));
      setIsEditingResultRows(false);
      setEditSuccess('Les lignes du résultat ont été enregistrées sur le bordereau.');
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCancelResultRowsEdit = () => {
    setEditableResultExpenses(getSaleResultExpenses(sale).map(toEditableCharge));
    setEditableExtraRevenueXaf(String(sale.extraRevenueXaf ?? ''));
    setIsEditingResultRows(false);
    setEditError(null);
    setEditSuccess(null);
  };

  const handleStartAllRowsEdit = () => {
    if (onSaveBars) {
      setEditableBars(sale.bars.map(toEditableBar));
      setIsEditingBars(true);
    }
    if (onSaveFixings) {
      setEditableFixings(getSaleFixings(sale).map(toEditableFixing));
      setIsEditingFixings(true);
    }
    if (onSaveSettlementLines) {
      handleStartCashRowsEdit();
      handleStartResultRowsEdit();
    }
    if (onSavePurchaseCost) {
      setEditablePurchaseCost(
        typeof sale.purchaseCostXaf === 'number' ? String(sale.purchaseCostXaf) : ''
      );
      setIsEditingPurchaseCost(true);
    }
    setEditError(null);
    setEditSuccess(null);
  };

  const handleCancelAllRowsEdit = () => {
    if (isEditingBars) handleCancelEdit();
    if (isEditingFixings) handleCancelFixingsEdit();
    if (isEditingCashRows) handleCancelCashRowsEdit();
    if (isEditingResultRows) handleCancelResultRowsEdit();
    setEditablePurchaseCost(
      typeof sale.purchaseCostXaf === 'number' ? String(sale.purchaseCostXaf) : ''
    );
    setIsEditingPurchaseCost(false);
    setEditError(null);
    setEditSuccess(null);
  };

  const isEditingAnyTable =
    isEditingBars ||
    isEditingFixings ||
    isEditingCashRows ||
    isEditingResultRows ||
    isEditingPurchaseCost;

  return (
    <div className="space-y-4 font-sans text-xs print:p-0 print:m-0">
      {/* Action Header in view mode */}
      {showPrintButton && (
        <div className="flex items-center justify-between no-print bg-[#FAF8F3] p-3 rounded-xl border border-[#E8D8BE]">
          <div className="flex items-center gap-2">
            <span className="font-mono font-black text-sm text-[#192A24]">
              {sale.reference}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                sale.status === 'settled'
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : 'bg-amber-100 text-amber-900 border border-amber-300'
              }`}
            >
              {sale.status === 'settled' ? 'Soldé' : 'Acompte versé / Solde dû'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {onAddAdvance && sale.balanceRemainingUsd > 0.01 && (
              <button
                type="button"
                onClick={() => onAddAdvance(sale)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer transition-colors shadow-2xs"
              >
                <Plus size={14} />
                <span>Encaisser en devise</span>
              </button>
            )}
            {onSaveBars && (isEditingAnyTable ? (
              <button
                type="button"
                onClick={handleCancelAllRowsEdit}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-gray-100 text-gray-800 text-xs font-bold border border-gray-300 cursor-pointer"
              >
                <X size={14} />
                <span>Annuler les modifications</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartAllRowsEdit}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D39725] hover:bg-[#c2871b] text-white text-xs font-bold cursor-pointer"
              >
                <Pencil size={14} />
                <span>Modifier le tableau</span>
              </button>
            ))}
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#192A24] hover:bg-[#253D34] text-white text-xs font-bold cursor-pointer transition-colors shadow-2xs"
            >
              <Printer size={14} />
              <span>Imprimer le bordereau</span>
            </button>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* THE OFFICIAL EXPORT SETTLEMENT SHEET (EXCEL DUBAI STYLE) */}
      {/* ======================================================== */}
      <div className="dubai-sheet-print bg-[#FAF7EE] border-2 border-[#2B3D41] rounded-lg shadow-sm overflow-hidden text-[#111827]">
        {/* Top Banner (Client & Date) */}
        <div className="bg-[#204B57] text-white px-4 py-2.5 flex items-center justify-between font-mono font-bold tracking-wider">
          <div className="min-w-0">
            <div className="text-sm font-black flex items-center gap-2">
              <span>{sale.clientName}</span>
              <span className="text-xs text-amber-300 font-normal">({sale.reference})</span>
            </div>
            {(sale.clientReference || sale.clientPhone || sale.clientCity || sale.clientEmail ||
              sale.clientBankName || sale.clientBankAccountNumber) && (
              <div className="mt-1 text-[10px] font-normal tracking-normal text-white/80">
                {[sale.clientReference, sale.clientPhone, sale.clientCity, sale.clientEmail]
                  .filter(Boolean)
                  .join(' · ')}
                {(sale.clientBankName || sale.clientBankAccountNumber) && (
                  <span>
                    {sale.clientReference || sale.clientPhone || sale.clientCity || sale.clientEmail ? ' · ' : ''}
                    Banque : {[sale.clientBankName, sale.clientBankAccountNumber].filter(Boolean).join(' · ')}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span>DATE</span>
            <span className="bg-white/10 px-2 py-0.5 rounded text-amber-200">{sale.date}</span>
          </div>
        </div>

        {/* 1. TABLE 1: BARS & ASSAY BREAKDOWN */}
        <div className="dubai-print-section">
        <div className="flex items-center justify-between p-3 pb-0">
          <span className="text-xs font-black text-[#2B3D41] uppercase tracking-wider font-mono">
            Détail des barres & titrage
          </span>
          {isEditingBars && (
            <div className="no-print flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleAddBar}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#D39725] hover:bg-[#c2871b] text-white text-[11px] font-bold cursor-pointer"
              >
                <Plus size={13} />
                Ajouter une ligne
              </button>
              <button
                type="button"
                onClick={handleCancelEdit}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-300 bg-white text-gray-800 text-[11px] font-bold hover:bg-gray-100 cursor-pointer"
              >
                <X size={13} /> Annuler
              </button>
              <button
                type="button"
                onClick={handleSaveBars}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-bold hover:bg-emerald-800 cursor-pointer"
              >
                <Check size={13} /> Enregistrer
              </button>
            </div>
          )}
        </div>
        {editError && (
          <p role="alert" className="no-print mx-3 mt-2 text-xs font-semibold text-red-700">
            {editError}
          </p>
        )}
        {editSuccess && (
          <p role="status" className="no-print mx-3 mt-2 text-xs font-semibold text-emerald-800">
            {editSuccess}
          </p>
        )}
        {isEditingBars && (
          <p className="no-print mx-3 mt-2 text-[10px] text-gray-600">
            Saisissez les valeurs directement dans les cellules. Carat, poids pur et onces sont recalculés automatiquement.
          </p>
        )}
        <div className="overflow-x-auto p-3">
          <table className="w-full text-center border-collapse border border-[#2B3D41] text-[11px] font-mono">
            <thead>
              <tr className="bg-[#2B3D41] text-white font-black text-[11px] tracking-wide">
                <th className="border border-[#4B5E63] py-2 px-2 w-16">SR NO</th>
                <th className="border border-[#4B5E63] py-2 px-2">BAR REF</th>
                <th className="border border-[#4B5E63] py-2 px-2 bg-[#36494D]">BAR WEIGHT</th>
                <th className="border border-[#4B5E63] py-2 px-2">SAMPLE WEIGHT</th>
                <th className="border border-[#4B5E63] py-2 px-2 bg-[#36494D]">GOLD (AU %)</th>
                <th className="border border-[#4B5E63] py-2 px-2">CARAT</th>
                <th className="border border-[#4B5E63] py-2 px-2 bg-[#36494D]">PURE WEIGHT</th>
                <th className="border border-[#4B5E63] py-2 px-2">OZ</th>
                {isEditingBars && <th className="no-print border border-[#4B5E63] py-2 px-1 w-10"></th>}
              </tr>
            </thead>
            <tbody>
              {displayedBars.map((b, index) => (
                <tr key={b.id || b.srNo} className="hover:bg-amber-100/30 transition-colors">
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/70 font-semibold text-gray-700">
                    {isEditingBars ? (
                      <input
                        aria-label={`Ligne ${index + 1}, numéro`}
                        value={editableBars[index].srNo}
                        onChange={(event) => updateEditableBar(index, 'srNo', event.target.value)}
                        className="w-full bg-transparent text-center focus:bg-amber-50 focus:outline-hidden"
                      />
                    ) : b.srNo}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-[#F6EDD6] font-bold text-[#192A24]">
                    {isEditingBars ? (
                      <input
                        aria-label={`Ligne ${index + 1}, référence`}
                        value={editableBars[index].barRef}
                        onChange={(event) => updateEditableBar(index, 'barRef', event.target.value)}
                        className="w-full bg-transparent text-center font-bold uppercase focus:bg-amber-50 focus:outline-hidden"
                      />
                    ) : b.barRef}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/90 font-mono font-bold text-right pr-3">
                    {isEditingBars ? (
                      <input
                        aria-label={`Ligne ${index + 1}, poids de la barre en grammes`}
                        inputMode="decimal"
                        value={editableBars[index].barWeight}
                        onChange={(event) => updateEditableBar(index, 'barWeight', event.target.value)}
                        className="w-full bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                      />
                    ) : formatNumber(b.barWeight, 3)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/70 font-mono text-right pr-3 text-gray-600">
                    {isEditingBars ? (
                      <input
                        aria-label={`Ligne ${index + 1}, poids de l’échantillon en grammes`}
                        inputMode="decimal"
                        value={editableBars[index].sampleWeight}
                        onChange={(event) => updateEditableBar(index, 'sampleWeight', event.target.value)}
                        className="w-full bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                      />
                    ) : formatNumber(b.sampleWeight, 3)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-[#F6EDD6] font-mono font-bold text-amber-950 text-right pr-3">
                    {isEditingBars ? (
                      <input
                        aria-label={`Ligne ${index + 1}, pureté de l’or`}
                        inputMode="decimal"
                        value={editableBars[index].goldPurity}
                        onChange={(event) => updateEditableBar(index, 'goldPurity', event.target.value)}
                        className="w-full bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                      />
                    ) : b.goldPurity.toFixed(4)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/70 font-mono font-bold text-right pr-3">
                    {formatNumber(b.carat, 2)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/90 font-mono font-black text-[#192A24] text-right pr-3">
                    {formatNumber(b.pureWeightGrams, 3)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/70 font-mono font-black text-amber-900 text-right pr-3">
                    {formatNumber(b.ounces, 3)}
                  </td>
                  {isEditingBars && (
                    <td className="no-print border border-[#C2BCA8] py-1 px-2 bg-white">
                      <button
                        type="button"
                        onClick={() => setEditableBars((current) =>
                          current.filter((_, rowIndex) => rowIndex !== index)
                        )}
                        className="text-gray-400 hover:text-red-600 p-1 cursor-pointer"
                        title="Supprimer cette ligne"
                        aria-label={`Supprimer la ligne ${index + 1}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}

              {/* Blank rows matching Excel look if few bars */}
              {!isEditingBars && Array.from({ length: Math.max(0, 3 - displayedBars.length) }).map((_, i) => (
                <tr key={`blank-${i}`} className="text-gray-300">
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-[#F6EDD6]/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-[#F6EDD6]/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/40">-</td>
                  <td className="border border-[#C2BCA8] py-1.5 px-2 bg-white/40">-</td>
                </tr>
              ))}

              {/* Table 1 Total Row */}
              <tr className="bg-[#2B3D41] text-white font-mono font-black text-xs">
                <td className="border border-[#4B5E63] py-2 px-2" colSpan={2}>
                  TOTAL GÉNÉRAL
                </td>
                <td className="border border-[#4B5E63] py-2 px-2 text-right pr-3 text-amber-200">
                  {formatNumber(displayedSale.totalGeneralWeightGrams, 3)}
                </td>
                <td className="border border-[#4B5E63] py-2 px-2 text-right pr-3 text-gray-300">
                  {formatNumber(displayedSale.totalSampleWeightGrams, 3)}
                </td>
                <td className="border border-[#4B5E63] py-2 px-2 text-right pr-3 text-amber-200">
                  {((displayedSale.totalGeneralWeightGrams + displayedSale.totalSampleWeightGrams) > 0
                    ? displayedSale.totalPureWeight24kGrams /
                      (displayedSale.totalGeneralWeightGrams + displayedSale.totalSampleWeightGrams)
                    : displayedSale.averagePurity || 0).toFixed(4)}
                </td>
                <td className="border border-[#4B5E63] py-2 px-2 text-right pr-3 text-gray-200">
                  {formatNumber(
                    (displayedSale.totalGeneralWeightGrams + displayedSale.totalSampleWeightGrams) > 0
                      ? (displayedSale.totalPureWeight24kGrams /
                          (displayedSale.totalGeneralWeightGrams + displayedSale.totalSampleWeightGrams)) *
                        24
                      : displayedSale.averageCarat || 0,
                    2
                  )}
                </td>
                <td className="border border-[#4B5E63] py-2 px-2 text-right pr-3 text-amber-300">
                  {formatNumber(displayedSale.totalPureWeight24kGrams, 3)}
                </td>
                <td className="border border-[#4B5E63] py-2 px-2 text-right pr-3 text-white">
                  {formatNumber(displayedSale.totalPureOunces, 3)}
                </td>
                {isEditingBars && <td className="no-print border border-[#4B5E63]"></td>}
              </tr>
            </tbody>
          </table>
        </div>
        <div className="mx-3 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C2BCA8] bg-white px-3 py-2 text-[11px] font-mono">
          <span className="font-bold text-[#2B3D41]">
            Perte Dubaï = (BAR WEIGHT + SAMPLE) après fonte - (BAR WEIGHT + SAMPLE) Dubaï
          </span>
          <strong className="text-red-700 font-mono tabular-nums">
            {explicitPostMeltTotalWithSample > 0 && displayedDubaiTotalWithSample > 0
              ? `${formatNumber(dubaiWeightLoss, 3)} g`
              : 'À calculer'}
          </strong>
        </div>
        </div>

        {/* 2. TABLE 2: FIXINGS */}
        <div className="dubai-print-section p-3 bg-[#FAF7EE] border-t-2 border-[#2B3D41]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-[11px] font-black text-[#2B3D41] uppercase tracking-wider font-mono">
              Fixings
            </div>
            {onSaveFixings && (
              <div className="flex items-center gap-1.5 no-print">
                {isEditingFixings ? (
                  <>
                    <button
                      type="button"
                      onClick={handleAddFixing}
                      className="flex items-center gap-1 rounded-lg bg-[#D39725] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#c2871b] cursor-pointer"
                    >
                      <Plus size={13} />
                      Ajouter une ligne
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelFixingsEdit}
                      className="flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-bold text-gray-800 hover:bg-gray-100 cursor-pointer"
                    >
                      <X size={13} />
                      Annuler
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveFixings}
                      className="flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <Check size={13} />
                      Enregistrer
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditableFixings(getSaleFixings(sale).map(toEditableFixing));
                      setIsEditingFixings(true);
                      setEditError(null);
                      setEditSuccess(null);
                    }}
                    className="flex items-center gap-1 rounded-lg bg-[#D39725] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#c2871b] cursor-pointer"
                  >
                    <Pencil size={13} />
                    Modifier les lignes
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-center border-collapse border border-[#2B3D41] text-[11px] font-mono">
              <thead>
                <tr className="bg-[#2B3D41] text-white font-black text-[11px]">
                  <th className="border border-[#4B5E63] py-1.5 px-3">DATE</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3">QTY (GRM)</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3">OZ</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3">PRICE ($/oz)</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3 bg-[#36494D]">TOTAL $</th>
                  {isEditingFixings && (
                    <th className="no-print border border-[#4B5E63] py-1.5 px-1 w-10"></th>
                  )}
                </tr>
              </thead>
              <tbody>
                {displayedFixings.map((fixing, index) => {
                  const rowTotalUsd = fixing.ounces * fixing.pricePerOunceUsd;
                  return (
                    <tr
                      key={fixing.id}
                      onClick={() => {
                        if (!isEditingFixings && onSaveFixings) {
                          setEditableFixings(getSaleFixings(sale).map(toEditableFixing));
                          setIsEditingFixings(true);
                          setEditError(null);
                          setEditSuccess(null);
                        }
                      }}
                      className={`hover:bg-amber-100/30 ${!isEditingFixings && onSaveFixings ? 'cursor-text' : ''}`}
                    >
                      <td className="border border-[#C2BCA8] py-1 px-2 bg-[#F59E0B] text-amber-950 font-black">
                        {isEditingFixings ? (
                          <input
                            aria-label={`Fixing ${index + 1}, date`}
                            value={editableFixings[index]?.date ?? ''}
                            onChange={(event) => updateEditableFixing(index, 'date', event.target.value)}
                            className="w-full min-w-24 bg-transparent text-center focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : fixing.date || 'PENDING'}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-2 bg-white font-bold text-right pr-3">
                        {isEditingFixings ? (
                          <input
                            aria-label={`Fixing ${index + 1}, quantité en grammes`}
                            inputMode="decimal"
                            value={editableFixings[index]?.quantityGrams ?? ''}
                            onChange={(event) => updateEditableFixing(index, 'quantityGrams', event.target.value)}
                            className="w-full min-w-16 bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : formatNumber(fixing.quantityGrams, 3)}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-2 bg-[#F6EDD6] font-bold text-right pr-3">
                        {isEditingFixings ?
                        //Facture
                        //if table is empty then the input should be empty
                        //La fature d'imprime tout le tableau
                        (
                          <input
                            aria-label={`Fixing ${index + 1}, quantité en onces`}
                            inputMode="decimal"
                            value={editableFixings[index]?.ounces ?? ''}
                            onChange={(event) => updateEditableFixing(index, 'ounces', event.target.value)}
                            className="w-full min-w-14 bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : formatNumber(fixing.ounces, 3)}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-2 bg-white font-black text-right pr-3">
                        {isEditingFixings ? (
                          <input
                            aria-label={`Fixing ${index + 1}, prix par once en dollars`}
                            inputMode="decimal"
                            value={editableFixings[index]?.pricePerOunceUsd ?? ''}
                            onChange={(event) => updateEditableFixing(index, 'pricePerOunceUsd', event.target.value)}
                            className="w-full min-w-20 bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : formatNumber(fixing.pricePerOunceUsd, 2)}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 bg-[#F59E0B] text-amber-950 font-black text-right pr-4">
                        ${formatNumber(rowTotalUsd, 2)}
                      </td>
                      {isEditingFixings && (
                        <td className="no-print border border-[#C2BCA8] py-1 px-1 bg-white">
                          <button
                            type="button"
                            onClick={() => setEditableFixings((current) =>
                              current.filter((_, rowIndex) => rowIndex !== index)
                            )}
                            className="text-gray-400 hover:text-red-600 p-1 cursor-pointer"
                            title="Supprimer cette ligne"
                            aria-label={`Supprimer le fixing ${index + 1}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}

                {/* Fixing Total Row */}
                <tr className="bg-[#2B3D41] text-white font-black">
                  <td className="border border-[#4B5E63] py-1.5 px-3">
                    TOTAL FIXING
                  </td>
                  <td className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 text-amber-200">
                    {formatNumber(totalFixingGrams, 3)}
                  </td>
                  <td className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 text-white">
                    {formatNumber(totalFixingOunces, 3)}
                  </td>
                  <td className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 text-gray-200">
                    ${formatNumber(averageFixingPrice, 2)}
                  </td>
                  <td className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 text-amber-300">
                    ${formatNumber(displayedSale.grossRevenueUsd, 2)}
                  </td>
                  {isEditingFixings && <td className="no-print border border-[#4B5E63]"></td>}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* 3. TABLE 3: CHARGES, ADVANCES & BALANCE */}
        <div className="dubai-print-section p-3 bg-[#FAF7EE] border-t-2 border-[#2B3D41]">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#2B3D41] font-mono">
              3. Frais, acomptes &amp; solde
            </span>
            <div className="no-print flex flex-wrap items-center gap-1.5">
              {isEditingCashRows ? (
                <>
                  <button
                    type="button"
                    onClick={handleAddEditableCharge}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#2B3D41] px-2 py-1 text-[10px] font-bold text-white hover:bg-[#1e2c2f] cursor-pointer"
                  >
                    <Plus size={12} /> Frais
                  </button>
                  <button
                    type="button"
                    onClick={handleAddEditableAdvance}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    <Plus size={12} /> Acompte
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelCashRowsEdit}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-[10px] font-bold text-gray-800 hover:bg-gray-100 cursor-pointer"
                  >
                    <X size={12} /> Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCashRows}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    <Check size={12} /> Enregistrer
                  </button>
                </>
              ) : onSaveSettlementLines ? (
                <button
                  type="button"
                  onClick={handleStartCashRowsEdit}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#D39725] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#c2871b] cursor-pointer"
                >
                  <Pencil size={12} /> Modifier les lignes
                </button>
              ) : null}
            </div>
          </div>
          {isEditingCashRows && (
            <p className="no-print mb-2 text-[10px] font-semibold text-amber-900">
              Les modifications des acomptes concernent ce bordereau uniquement ; elles ne modifient pas les mouvements de caisse ou de devises.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse border border-[#2B3D41] text-[11px] font-mono">
              <thead>
                <tr className="bg-[#2B3D41] text-white font-black text-[11px]">
                  <th className="border border-[#4B5E63] py-1.5 px-3 w-28">DATE</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3">DESCRIPTION / INTITULÉ</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3 w-32">DÉTAILS / TAUX</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 w-36">TOTAL AED</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 w-36 bg-[#36494D]">
                    TOTAL $
                  </th>
                  {isEditingCashRows && (
                    <th className="no-print border border-[#4B5E63] w-12"></th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#C2BCA8]">
                {/* Charges */}
                {displayedSale.charges.map((c, index) => {
                  const aed = c.amountAed ?? c.amountUsd * aedRate;
                  return (
                    <tr key={c.id} className="hover:bg-amber-100/30">
                      <td className="border border-[#C2BCA8] py-1 px-3 bg-white text-gray-700">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Frais ${index + 1}, date`}
                            value={editableCharges[index]?.date ?? ''}
                            onChange={(event) => updateEditableCharge(index, 'date', event.target.value)}
                            className="w-full bg-transparent focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : c.date || sale.date}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 bg-white font-bold text-gray-900 uppercase">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Frais ${index + 1}, intitulé`}
                            value={editableCharges[index]?.label ?? ''}
                            onChange={(event) => updateEditableCharge(index, 'label', event.target.value)}
                            className="w-full bg-transparent font-bold uppercase focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : c.label}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 bg-white/70 text-gray-600">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Frais ${index + 1}, détails`}
                            value={editableCharges[index]?.rateOrDetails ?? ''}
                            onChange={(event) => updateEditableCharge(index, 'rateOrDetails', event.target.value)}
                            className="w-full bg-transparent focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : c.rateOrDetails || '—'}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 bg-white text-right pr-4 font-mono">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Frais ${index + 1}, montant AED`}
                            inputMode="decimal"
                            value={editableCharges[index]?.amountAed ?? ''}
                            onChange={(event) => updateEditableCharge(index, 'amountAed', event.target.value)}
                            className="w-full min-w-20 bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                          />
                        ) : `AED ${formatNumber(aed, 2)}`}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 bg-[#F6EDD6] text-right pr-4 font-mono font-bold text-gray-900">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Frais ${index + 1}, montant USD`}
                            inputMode="decimal"
                            value={editableCharges[index]?.amountUsd ?? ''}
                            onChange={(event) => updateEditableCharge(index, 'amountUsd', event.target.value)}
                            className="w-full min-w-20 bg-transparent text-right focus:bg-white/70 focus:outline-hidden"
                          />
                        ) : `$${formatNumber(c.amountUsd, 2)}`}
                      </td>
                      {isEditingCashRows && (
                        <td className="no-print border border-[#C2BCA8] bg-white text-center">
                          <button
                            type="button"
                            onClick={() => setEditableCharges((current) =>
                              current.filter((_, rowIndex) => rowIndex !== index)
                            )}
                            className="p-1 text-gray-400 hover:text-red-600 cursor-pointer"
                            title={`Supprimer le frais ${index + 1}`}
                            aria-label={`Supprimer le frais ${index + 1}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}

                {/* Advances / Acomptes reçus */}
                {displayedSale.advances.map((adv, index) => {
                  const aed = adv.amountAed ?? adv.amountUsd * aedRate;
                  return (
                    <tr key={adv.id} className="bg-[#F59E0B]/20 font-bold">
                      <td className="border border-[#C2BCA8] py-1.5 px-3 text-amber-950 font-black">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Acompte ${index + 1}, date`}
                            value={editableAdvances[index]?.date ?? ''}
                            onChange={(event) => updateEditableAdvance(index, 'date', event.target.value)}
                            className="w-full bg-transparent text-amber-950 focus:bg-white/60 focus:outline-hidden"
                          />
                        ) : adv.date || sale.date}
                      </td>
                      <td className="border border-[#C2BCA8] py-1.5 px-3 text-amber-950 font-black uppercase">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Acompte ${index + 1}, intitulé`}
                            value={editableAdvances[index]?.label ?? ''}
                            onChange={(event) => updateEditableAdvance(index, 'label', event.target.value)}
                            className="w-full bg-transparent text-amber-950 font-black uppercase focus:bg-white/60 focus:outline-hidden"
                          />
                        ) : adv.label}
                      </td>
                      <td className="border border-[#C2BCA8] py-1.5 px-3 text-amber-800 text-[10px]">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Acompte ${index + 1}, détails`}
                            value={editableAdvances[index]?.note ?? ''}
                            onChange={(event) => updateEditableAdvance(index, 'note', event.target.value)}
                            placeholder="Détails de l’acompte"
                            className="w-full bg-transparent text-amber-900 focus:bg-white/60 focus:outline-hidden"
                          />
                        ) : adv.note || (adv.currency
                          ? `Stock devise ${adv.currency}`
                          : adv.account
                            ? `Encaissé via ${adv.account}`
                            : 'Acompte reçu')}
                      </td>
                      <td className="border border-[#C2BCA8] py-1.5 px-3 text-right pr-4 font-mono font-black text-amber-950">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Acompte ${index + 1}, montant AED`}
                            inputMode="decimal"
                            value={editableAdvances[index]?.amountAed ?? ''}
                            onChange={(event) => updateEditableAdvance(index, 'amountAed', event.target.value)}
                            className="w-full min-w-20 bg-transparent text-right text-amber-950 focus:bg-white/60 focus:outline-hidden"
                          />
                        ) : `AED ${formatNumber(aed, 2)}`}
                      </td>
                      <td className="border border-[#C2BCA8] py-1.5 px-3 bg-[#F59E0B]/40 text-right pr-4 font-mono font-black text-amber-950">
                        {isEditingCashRows ? (
                          <input
                            aria-label={`Acompte ${index + 1}, montant USD`}
                            inputMode="decimal"
                            value={editableAdvances[index]?.amountUsd ?? ''}
                            onChange={(event) => updateEditableAdvance(index, 'amountUsd', event.target.value)}
                            className="w-full min-w-20 bg-transparent text-right text-amber-950 focus:bg-white/60 focus:outline-hidden"
                          />
                        ) : `$${formatNumber(adv.amountUsd, 2)}`}
                      </td>
                      {isEditingCashRows && (
                        <td className="no-print border border-[#C2BCA8] bg-[#F59E0B]/20 text-center">
                          <button
                            type="button"
                            onClick={() => setEditableAdvances((current) =>
                              current.filter((_, rowIndex) => rowIndex !== index)
                            )}
                            className="p-1 text-amber-800 hover:text-red-700 cursor-pointer"
                            title={`Supprimer l’acompte ${index + 1}`}
                            aria-label={`Supprimer l’acompte ${index + 1}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}

                {/* TOTAL WITHDRAW */}
                <tr className="bg-[#2B3D41] text-white font-black text-xs">
                  <td className="border border-[#4B5E63] py-2 px-3 text-right pr-4" colSpan={3}>
                    TOTAL WITHDRAW (Frais & Acomptes)
                  </td>
                  <td className="border border-[#4B5E63] py-2 px-3 text-right pr-4 text-amber-200">
                    AED {formatNumber(displayedSale.totalWithdrawAed || displayedSale.totalWithdrawUsd * aedRate, 2)}
                  </td>
                  <td className="border border-[#4B5E63] py-2 px-3 text-right pr-4 text-amber-300">
                    ${formatNumber(displayedSale.totalWithdrawUsd, 2)}
                  </td>
                  {isEditingCashRows && <td className="no-print border border-[#4B5E63]"></td>}
                </tr>

                {/* FINAL BALANCE ROW */}
                <tr className="bg-[#204B57] text-white font-black text-sm tracking-wide">
                  <td className="border border-[#204B57] py-2.5 px-3" colSpan={3}>
                    <div className="flex items-center justify-between">
                      <span className="uppercase text-amber-300">BALANCE (SOLDE RESTANT DÛ)</span>
                      <span className="text-[11px] text-gray-300 font-normal">
                        ≈ {formatMoney(Math.round(displayedSale.balanceRemainingUsd * xafRate))} FCFA
                      </span>
                    </div>
                  </td>
                  <td className="border border-[#204B57] py-2.5 px-3 text-right pr-4 text-amber-200 text-sm">
                    AED {formatNumber(displayedSale.balanceRemainingAed || displayedSale.balanceRemainingUsd * aedRate, 2)}
                  </td>
                  <td className="border border-[#204B57] py-2.5 px-3 text-right pr-4 text-white text-base font-black bg-[#163842]">
                    ${formatNumber(displayedSale.balanceRemainingUsd, 2)}
                  </td>
                  {isEditingCashRows && <td className="no-print border border-[#204B57] bg-[#204B57]"></td>}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* 4. TABLE 4: RÉSULTAT (BÉNÉFICE OU PERTE) */}
        <div className="dubai-print-section p-3 bg-[#FAF7EE] border-t-2 border-[#2B3D41]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-black text-[#2B3D41] uppercase tracking-wider font-mono">
              4. Résultat de l&apos;Opération (Bénéfice / Perte)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded text-[10px] font-black font-mono uppercase tracking-wider ${
                  isProfitResult
                    ? 'bg-emerald-700 text-white'
                    : isLossResult
                      ? 'bg-red-700 text-white'
                      : 'bg-[#204B57] text-amber-200'
                }`}
              >
                {isProfitResult ? 'BÉNÉFICE' : isLossResult ? 'PERTE' : 'ÉQUILIBRE'}
              </span>
              {isEditingResultRows ? (
                <>
                  <button
                    type="button"
                    onClick={handleAddResultExpense}
                    className="no-print inline-flex items-center gap-1 rounded-lg bg-[#2B3D41] px-2 py-1 text-[10px] font-bold text-white hover:bg-[#1e2c2f] cursor-pointer"
                  >
                    <Plus size={12} /> Ajouter une dépense
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelResultRowsEdit}
                    className="no-print inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-[10px] font-bold text-gray-800 hover:bg-gray-100 cursor-pointer"
                  >
                    <X size={12} /> Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveResultRows}
                    className="no-print inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    <Check size={12} /> Enregistrer
                  </button>
                </>
              ) : onSaveSettlementLines ? (
                <button
                  type="button"
                  onClick={handleStartResultRowsEdit}
                  className="no-print inline-flex items-center gap-1 rounded-lg bg-[#D39725] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#c2871b] cursor-pointer"
                >
                  <Pencil size={12} /> Modifier les lignes
                </button>
              ) : null}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse border border-[#2B3D41] text-[11px] font-mono">
              <thead>
                <tr className="bg-[#2B3D41] text-white font-black text-[11px]">
                  <th className="border border-[#4B5E63] py-1.5 px-3">ÉLÉMENT DE RÉSULTAT</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3">SOURCE / DÉTAIL</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 w-32">MONTANT USD</th>
                  <th className="border border-[#4B5E63] py-1.5 px-3 text-right pr-4 w-44 bg-[#36494D]">
                    MONTANT FCFA
                  </th>
                  {isEditingResultRows && <th className="no-print border border-[#4B5E63] w-10"></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#C2BCA8]">
                <tr className="bg-white">
                  <td className="border border-[#C2BCA8] py-1 px-3 font-bold text-gray-900">
                    Revenu brut de la vente (Fixings)
                  </td>
                  <td className="border border-[#C2BCA8] py-1 px-3 text-gray-600">
                    {formatNumber(totalFixingOunces, 3)} oz
                  </td>
                  <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold">
                    ${formatNumber(displayedSale.grossRevenueUsd, 2)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold bg-[#F6EDD6]">
                    {formatMoney(displayedRevenueXaf)} FCFA
                  </td>
                  {isEditingResultRows && <td className="no-print border border-[#C2BCA8]"></td>}
                </tr>
                {(extraRevenueXaf > 0 || isEditingResultRows) && (
                  <tr className="bg-white">
                    <td className="border border-[#C2BCA8] py-1 px-3 font-bold text-gray-900">
                      Revenu complémentaire (Tableau 4)
                    </td>
                    <td className="border border-[#C2BCA8] py-1 px-3 text-gray-600">
                      Ajouté au résultat
                    </td>
                    <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold">
                      ${formatNumber(extraRevenueUsd, 2)}
                    </td>
                    <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold bg-[#F6EDD6]">
                      {isEditingResultRows ? (
                        <input
                          aria-label="Revenu complémentaire en FCFA"
                          inputMode="decimal"
                          value={editableExtraRevenueXaf}
                          onChange={(event) => setEditableExtraRevenueXaf(event.target.value)}
                          className="no-print w-full bg-transparent text-right focus:bg-white focus:outline-hidden"
                        />
                      ) : `${formatMoney(extraRevenueXaf)} FCFA`}
                    </td>
                    {isEditingResultRows && <td className="no-print border border-[#C2BCA8]"></td>}
                  </tr>
                )}
                <tr className="bg-white">
                  <td className="border border-[#C2BCA8] py-1 px-3 font-bold text-gray-900">
                    Coût d&apos;achat de l&apos;or
                  </td>
                  <td className="border border-[#C2BCA8] py-1 px-3 text-gray-600">
                    <div className="flex items-center justify-between gap-2">
                      <span>{purchaseCostSource}</span>
                      {!isEditingPurchaseCost ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditablePurchaseCost(String(purchaseCostXaf));
                            setIsEditingPurchaseCost(true);
                          }}
                          className="no-print inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[10px] font-bold text-amber-900 cursor-pointer"
                          title="Corriger le coût d'achat de l'or pour cette vente"
                        >
                          <Pencil size={10} />
                          <span>Corriger</span>
                        </button>
                      ) : (
                        <div className="no-print flex items-center gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={editablePurchaseCost}
                            onChange={(e) => setEditablePurchaseCost(e.target.value)}
                            placeholder="FCFA (vide = auto)"
                            className="w-28 px-1.5 py-0.5 rounded border border-amber-400 bg-white text-right font-mono font-bold text-gray-900"
                          />
                          <button
                            type="button"
                            onClick={handleSavePurchaseCostClick}
                            className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                            title="Enregistrer"
                          >
                            <Check size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsEditingPurchaseCost(false)}
                            className="p-1 rounded bg-gray-200 text-gray-700 hover:bg-gray-300 cursor-pointer"
                            title="Annuler"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 text-gray-700 font-bold">
                    -${formatNumber(purchaseCostUsd, 2)}
                  </td>
                  <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold bg-[#F6EDD6]">
                    -{formatMoney(purchaseCostXaf)} FCFA
                  </td>
                  {isEditingResultRows && <td className="no-print border border-[#C2BCA8]"></td>}
                </tr>
                {(() => {
                  const expenseItems = displayedResultExpenses;
                  if (isEditingResultRows) {
                    return (
                      <>
                        {expenseItems.map((exp, index) => {
                          const expXaf = exp.amountXaf ?? Math.round((exp.amountUsd || 0) * xafRate);
                          const expUsd = exp.amountUsd || (xafRate > 0 ? expXaf / xafRate : 0);
                          return (
                            <tr key={exp.id} className="bg-white">
                              <td className="border border-[#C2BCA8] p-1 font-bold text-gray-900">
                                <input
                                  aria-label={`Dépense résultat ${index + 1}, intitulé`}
                                  value={editableResultExpenses[index]?.label ?? ''}
                                  onChange={(event) => updateEditableResultExpense(index, 'label', event.target.value)}
                                  className="w-full bg-transparent px-2 py-0.5 font-bold focus:bg-amber-50 focus:outline-hidden"
                                />
                              </td>
                              <td className="border border-[#C2BCA8] p-1 text-gray-600">
                                <input
                                  aria-label={`Dépense résultat ${index + 1}, détails`}
                                  value={editableResultExpenses[index]?.rateOrDetails ?? ''}
                                  onChange={(event) => updateEditableResultExpense(index, 'rateOrDetails', event.target.value)}
                                  className="w-full bg-transparent px-2 py-0.5 focus:bg-amber-50 focus:outline-hidden"
                                />
                              </td>
                              <td className="border border-[#C2BCA8] p-1 text-right pr-2 text-gray-700 font-bold">
                                <div className="flex items-center justify-end gap-1">
                                  <span>-$</span>
                                  <input
                                    aria-label={`Dépense résultat ${index + 1}, montant USD`}
                                    inputMode="decimal"
                                    value={editableResultExpenses[index]?.amountUsd ?? ''}
                                    onChange={(event) => updateEditableResultExpense(index, 'amountUsd', event.target.value)}
                                    className="no-print w-full min-w-16 bg-transparent text-right focus:bg-amber-50 focus:outline-hidden"
                                  />
                                  <span className="hidden print:inline">{formatNumber(expUsd, 2)}</span>
                                </div>
                              </td>
                              <td className="border border-[#C2BCA8] p-1 text-right pr-2 font-bold bg-[#F6EDD6]">
                                <div className="flex items-center justify-end gap-1">
                                  <input
                                    aria-label={`Dépense résultat ${index + 1}, montant FCFA`}
                                    inputMode="decimal"
                                    value={editableResultExpenses[index]?.amountXaf ?? ''}
                                    onChange={(event) => updateEditableResultExpense(index, 'amountXaf', event.target.value)}
                                    className="no-print w-full min-w-20 bg-transparent text-right focus:bg-white focus:outline-hidden"
                                  />
                                  <span className="hidden print:inline">{formatMoney(expXaf)}</span>
                                  <span className="text-[10px] font-bold text-gray-600">FCFA</span>
                                </div>
                              </td>
                              <td className="no-print border border-[#C2BCA8] text-center">
                                <button
                                  type="button"
                                  onClick={() => setEditableResultExpenses((current) =>
                                    current.filter((_, rowIndex) => rowIndex !== index)
                                  )}
                                  className="p-1 text-gray-400 hover:text-red-600 cursor-pointer"
                                  title={`Supprimer la dépense résultat ${index + 1}`}
                                  aria-label={`Supprimer la dépense résultat ${index + 1}`}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {expenseItems.length === 0 && (
                          <tr className="bg-white">
                            <td colSpan={5} className="border border-[#C2BCA8] px-3 py-2 text-center text-gray-500">
                              Aucune dépense de résultat. Utilisez « Ajouter une dépense » pour en créer une.
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  }
                  if (expenseItems.length > 0) {
                    return expenseItems.map((exp) => {
                      const expXaf =
                        exp.amountXaf && exp.amountXaf > 0
                          ? exp.amountXaf
                          : Math.round((exp.amountUsd || 0) * xafRate);
                      const expUsd =
                        exp.amountUsd && exp.amountUsd > 0
                          ? exp.amountUsd
                          : xafRate > 0
                            ? expXaf / xafRate
                            : 0;
                      return (
                        <tr key={exp.id} className="bg-white">
                          <td className="border border-[#C2BCA8] py-1 px-3 font-bold text-gray-900">
                            {exp.label || 'FRAIS / DÉPENSES'}
                          </td>
                          <td className="border border-[#C2BCA8] py-1 px-3 text-gray-600">
                            {exp.rateOrDetails || 'Saisi au tableau 4'}
                          </td>
                          <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 text-gray-700 font-bold">
                            -${formatNumber(expUsd, 2)}
                          </td>
                          <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold bg-[#F6EDD6]">
                            -{formatMoney(expXaf)} FCFA
                          </td>
                          {isEditingResultRows && <td className="no-print border border-[#C2BCA8]"></td>}
                        </tr>
                      );
                    });
                  }

                  const displayedExpenseUsd = xafRate > 0 ? chargesXaf / xafRate : 0;
                  return (
                    <tr className="bg-white">
                      <td className="border border-[#C2BCA8] py-1 px-3 font-bold text-gray-900">
                        Frais &amp; dépenses (Tableau 4)
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 text-gray-600">
                        {chargesXaf > 0
                          ? 'Frais saisis au tableau 4'
                          : 'Aucun frais interne saisi au tableau 4'}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 text-gray-700 font-bold">
                        -${formatNumber(displayedExpenseUsd, 2)}
                      </td>
                      <td className="border border-[#C2BCA8] py-1 px-3 text-right pr-4 font-bold bg-[#F6EDD6]">
                        -{formatMoney(chargesXaf)} FCFA
                      </td>
                      {isEditingResultRows && <td className="no-print border border-[#C2BCA8]"></td>}
                    </tr>
                  );
                })()}
                <tr
                  className={`text-white font-black text-sm tracking-wide ${
                    isProfitResult
                      ? 'bg-emerald-800'
                      : isLossResult
                        ? 'bg-red-800'
                        : 'bg-[#204B57]'
                  }`}
                >
                  <td className="border border-[#2B3D41] py-2 px-3" colSpan={2}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="uppercase">
                        4. RÉSULTAT NET : {isProfitResult ? 'BÉNÉFICE' : isLossResult ? 'PERTE' : 'ÉQUILIBRE'}
                      </span>
                      <span className="text-[11px] font-semibold text-white/90">
                        {displayedRevenueXaf > 0
                          ? `Marge : ${marginPercent >= 0 ? '+' : ''}${formatNumber(marginPercent, 2)}% · AED ${netResultAed >= 0 ? '+' : ''}${formatNumber(netResultAed, 2)}`
                          : ''}
                      </span>
                    </div>
                  </td>
                  <td className="border border-[#2B3D41] py-2 px-3 text-right pr-4">
                    {netResultUsd >= 0 ? '+' : '-'}${formatNumber(Math.abs(netResultUsd), 2)}
                  </td>
                  <td className="border border-[#2B3D41] py-2 px-3 text-right pr-4 text-base bg-black/20">
                    {netResultXaf > 0 ? '+' : netResultXaf < 0 ? '-' : ''}
                    {formatMoney(Math.abs(netResultXaf))} FCFA
                  </td>
                  {isEditingResultRows && <td className="no-print border border-[#2B3D41]"></td>}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Sheet Footer Notes */}
        <div className="p-3 bg-[#FAF7EE] border-t border-[#C2BCA8] flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-gray-600 gap-2 font-mono">
          <div>
            Taux de change appliqués : 1 USD = <strong>{aedRate.toFixed(2)} AED</strong> · 1 USD ={' '}
            <strong>{xafRate.toFixed(2)} FCFA</strong>
          </div>
          <div className="font-bold text-[#192A24]">
            CAMSGOLD International · Dubai Export Settlement
          </div>
        </div>
      </div>
    </div>
  );
};
