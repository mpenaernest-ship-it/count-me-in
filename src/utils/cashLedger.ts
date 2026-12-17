import { LedgerEntry } from '../types';

type CashLedgerOperation = Pick<
  LedgerEntry,
  | 'account'
  | 'beneficiary'
  | 'direction'
  | 'isCashDeposit'
  | 'isCashWithdrawal'
  | 'isCompensation'
  | 'isIncome'
  | 'depositor'
  | 'notes'
  | 'subtitle'
  | 'title'
  | 'voidedAt'
>;

const normalizeCashLedgerText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const isCompensationOperation = (operation: CashLedgerOperation): boolean =>
  operation.isCompensation === true ||
  normalizeCashLedgerText(operation.account || '').includes('compensation') ||
  normalizeCashLedgerText(operation.title).includes('imputation');

export const isCashDepositOperation = (operation: CashLedgerOperation): boolean => {
  if (operation.voidedAt) return false;
  if (operation.direction === 'IN') return true;
  if (operation.direction === 'OUT') return false;

  if (operation.isCashDeposit === true) return true;
  if (operation.isCashWithdrawal === true) return false;

  if (!isCompensationOperation(operation)) return operation.isIncome === true;

  const title = normalizeCashLedgerText(operation.title);
  if (title.includes('imputation depot') || title.includes('compensation depot')) return true;
  if (
    title.includes('imputation avance') ||
    title.includes('compensation retrait') ||
    title.includes('compensation sortie')
  ) {
    return false;
  }

  return operation.isIncome === true;
};
