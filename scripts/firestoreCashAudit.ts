import { signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { auth, db } from '../src/firebase/config';
import { LedgerEntry } from '../src/types';

type AccountBalances = Record<string, number>;

const normalizeText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const isCompensation = (operation: LedgerEntry): boolean =>
  operation.isCompensation === true ||
  normalizeText(operation.account || '').includes('compensation') ||
  normalizeText(operation.title).includes('imputation');

const operationDirection = (operation: LedgerEntry): 'IN' | 'OUT' | null => {
  if (operation.direction === 'IN') return 'IN';
  if (operation.direction === 'OUT') return 'OUT';
  if (operation.isCashDeposit === true) return 'IN';
  if (operation.isCashWithdrawal === true) return 'OUT';
  if (!isCompensation(operation)) return operation.isIncome === true ? 'IN' : operation.isIncome === false ? 'OUT' : null;

  const title = normalizeText(operation.title);
  if (title.includes('imputation depot') || title.includes('compensation depot')) return 'IN';
  if (
    title.includes('imputation avance') ||
    title.includes('compensation retrait') ||
    title.includes('compensation sortie')
  ) {
    return 'OUT';
  }
  return operation.isIncome === true ? 'IN' : operation.isIncome === false ? 'OUT' : null;
};

const calculateAccountBalances = (
  operations: LedgerEntry[],
  accountNames: string[]
): AccountBalances => {
  const balances: AccountBalances = Object.fromEntries(accountNames.map((name) => [name, 0]));

  for (const operation of operations) {
    if (operation.voidedAt || operation.isCashNeutral || !Number.isFinite(operation.amount) || operation.amount <= 0) {
      continue;
    }

    const direction = operationDirection(operation);

    if (operation.isOpeningBalance) {
      if (operation.account) {
        balances[operation.account] = (balances[operation.account] ?? 0) + operation.amount;
      }
      continue;
    }

    if (isCompensation(operation)) {
      if (operation.account) {
        const delta = direction === 'IN' ? operation.amount : direction === 'OUT' ? -operation.amount : 0;
        balances[operation.account] = (balances[operation.account] ?? 0) + delta;
      }
      continue;
    }

    if (operation.isTransfer && operation.isDeposit && operation.depositDetails) {
      const fromAccount = operation.depositDetails.fromAccount || 'Caisse (espèces)';
      const toAccount = operation.depositDetails.targetBank;
      balances[fromAccount] = (balances[fromAccount] ?? 0) - operation.amount;
      if (toAccount) balances[toAccount] = (balances[toAccount] ?? 0) + operation.amount;
      continue;
    }

    if (operation.isTransfer && operation.subtitle.includes('→')) {
      const [fromAccount, toAccount] = operation.subtitle.split('→').map((value) => value.trim());
      if (fromAccount) balances[fromAccount] = (balances[fromAccount] ?? 0) - operation.amount;
      if (toAccount) balances[toAccount] = (balances[toAccount] ?? 0) + operation.amount;
      continue;
    }

    if (operation.isClientTransfer) {
      const fromAccount = operation.clientTransferDetails?.fromAccount || operation.account;
      if (fromAccount) balances[fromAccount] = (balances[fromAccount] ?? 0) - operation.amount;
      continue;
    }

    if (operation.account) {
      const delta = direction === 'IN' ? operation.amount : direction === 'OUT' ? -operation.amount : 0;
      balances[operation.account] = (balances[operation.account] ?? 0) + delta;
    }
  }

  return balances;
};

const formatAmount = (value: number): string =>
  new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(value));

async function main(): Promise<void> {
  const email = process.env.FIREBASE_AUDIT_EMAIL?.trim();
  const password = process.env.FIREBASE_AUDIT_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'Authentification requise. Définissez FIREBASE_AUDIT_EMAIL et FIREBASE_AUDIT_PASSWORD dans le terminal.'
    );
  }

  await signInWithEmailAndPassword(auth, email, password);
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Connexion Firestore impossible.');

  const profile = await getDoc(doc(db, 'users', currentUser.uid));
  if (
    !currentUser.emailVerified ||
    !profile.exists() ||
    profile.data().active !== true ||
    !['ADMIN', 'CASHIER', 'BUYER', 'SALES', 'AUDITOR'].includes(profile.data().role)
  ) {
    throw new Error('Le compte ne possède pas un profil Firestore autorisé à lire les données.');
  }

  const [operationsSnapshot, accountsSnapshot] = await Promise.all([
    getDocs(collection(db, 'operations')),
    getDoc(doc(db, 'accounts', 'main_balances')),
  ]);

  const operations = operationsSnapshot.docs.map((snapshot) => ({
    ...snapshot.data(),
    id: snapshot.data().id || snapshot.id,
  })) as LedgerEntry[];

  const storedBalances =
    accountsSnapshot.exists() && accountsSnapshot.data().balances
      ? (accountsSnapshot.data().balances as AccountBalances)
      : {};

  const accountNames = Array.from(
    new Set([
      ...Object.keys(storedBalances),
      ...operations.map((operation) => operation.account).filter((value): value is string => Boolean(value)),
      'Caisse (espèces)',
    ])
  );

  const calculatedBalances = calculateAccountBalances(operations, accountNames);

  const issues: Array<{ type: string; id?: string; details: string }> = [];
  const duplicateIds = new Set<string>();
  const seenIds = new Set<string>();

  for (const operation of operations) {
    if (seenIds.has(operation.id)) duplicateIds.add(operation.id);
    seenIds.add(operation.id);

    if (!operation.voidedAt) {
      if (!operation.account && !operation.isTransfer && !operation.isClientTransfer && !isCompensation(operation)) {
        issues.push({ type: 'account_missing', id: operation.id, details: operation.title });
      }
      if (!Number.isFinite(operation.amount) || operation.amount <= 0) {
        issues.push({ type: 'invalid_amount', id: operation.id, details: `${operation.title}: ${operation.amount}` });
      }
      if (!operation.direction && operationDirection(operation) === null) {
        issues.push({ type: 'direction_missing', id: operation.id, details: operation.title });
      }
      if (
        operation.direction &&
        operation.isIncome !== undefined &&
        ((operation.direction === 'IN') !== operation.isIncome)
      ) {
        issues.push({ type: 'direction_conflict', id: operation.id, details: operation.title });
      }
    }
  }

  for (const id of duplicateIds) {
    issues.push({ type: 'duplicate_id', id, details: 'Plusieurs documents utilisent cet identifiant.' });
  }

  const discrepancyAccounts = accountNames
    .map((name) => ({
      account: name,
      stored: storedBalances[name] ?? 0,
      calculated: calculatedBalances[name] ?? 0,
      difference: (calculatedBalances[name] ?? 0) - (storedBalances[name] ?? 0),
    }))
    .filter((row) => Math.abs(row.difference) > 1);

  const voidedCount = operations.filter((operation) => Boolean(operation.voidedAt)).length;
  const report = {
    generatedAt: new Date().toISOString(),
    projectId: db.app.options.projectId,
    operationsCount: operations.length,
    voidedCount,
    activeCount: operations.length - voidedCount,
    discrepancyAccounts,
    issues,
  };

  console.log(JSON.stringify(report, null, 2));

  for (const row of discrepancyAccounts) {
    console.log(
      `[ECART] ${row.account}: enregistré ${formatAmount(row.stored)} F, journal ${formatAmount(row.calculated)} F, différence ${formatAmount(row.difference)} F`
    );
  }

  if (discrepancyAccounts.length === 0 && issues.length === 0) {
    console.log('[OK] Aucun écart comptable détecté.');
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
