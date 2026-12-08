import { LedgerEntry } from '../types';

type CashLedgerOperation = Pick<
  LedgerEntry,
  | 'account'
  | 'beneficiary'
  | 'isCashDeposit'
  | 'isCashWithdrawal'
  | 'isCompensation'
  | 'isIncome'
  | 'depositor'
  | 'notes'
  | 'subtitle'
  | 'title'
>;

const normalizeCashLedgerText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const isCompensationOperation = (operation: CashLedgerOperation): boolean =>
  operation.isCompensation === true ||
  normalizeCashLedgerText(operation.account || '').includes('compensation') ||
  normalizeCashLedgerText(operation.title).includes('imputation');

export const isCashDepositOperation = (operation: CashLedgerOperation): boolean => {
  const isSherifCompensation =
    isCompensationOperation(operation) &&
    [operation.title, operation.subtitle, operation.depositor, operation.beneficiary, operation.notes]
      .filter((value): value is string => Boolean(value))
      .some((value) =>
        normalizeCashLedgerText(value)
          .split(/[^a-z0-9]+/)
          .some((word) => word === 'sherif' || word === 'cherif')
      );
  if (isSherifCompensation) return true;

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
