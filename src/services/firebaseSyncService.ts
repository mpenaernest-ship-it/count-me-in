import {
  collection,
  deleteDoc,
  doc,
  setDoc,
  onSnapshot,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import {
  Contact,
  LedgerEntry,
  PurchaseRecord,
  GoldStockMovement,
  CurrencyStockMovement,
  Partner,
  Partnership,
  PartnershipCashMovement,
  PartnershipLoan,
  PurchaseFormulaConfig,
  SaleRecord,
  Employee,
  SalaryPaymentRecord,
  CashDeletionRecord,
} from '../types';

export const FirebaseSyncService = {
  // Save entire purchase
  async savePurchase(purchase: PurchaseRecord): Promise<void> {
    try {
      await setDoc(doc(db, 'purchases', purchase.id), {
        ...JSON.parse(JSON.stringify(purchase)),
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.warn('Firebase savePurchase fallback to local:', error);
    }
  },

  async deletePurchase(purchaseId: string): Promise<void> {
    try {
      if (!purchaseId) return;
      await deleteDoc(doc(db, 'purchases', purchaseId));
    } catch (error) {
      console.warn('Firebase deletePurchase error:', error);
    }
  },

  // Save stock movement
  async saveStockMovement(movement: GoldStockMovement): Promise<void> {
    try {
      await setDoc(doc(db, 'stock_movements', movement.id), {
        ...movement,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.warn('Firebase saveStockMovement fallback to local:', error);
    }
  },

  async deleteStockMovement(movementId: string): Promise<void> {
    try {
      if (!movementId) return;
      await deleteDoc(doc(db, 'stock_movements', movementId));
    } catch (error) {
      console.warn('Firebase deleteStockMovement error:', error);
    }
  },

  // Save sale record
  async saveSaleRecord(saleDoc: {
    id: string;
    description: string;
    profit: number;
    revenue: number;
    weightGrams: number;
    karat: string;
    category?: string;
    targetAccount?: string;
    date: string;
  }): Promise<void> {
    try {
      await setDoc(doc(db, 'sales', saleDoc.id), {
        ...saleDoc,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.warn('Firebase saveSaleRecord fallback to local:', error);
    }
  },

  async saveFullSaleRecord(sale: SaleRecord): Promise<void> {
    try {
      const payload = JSON.parse(JSON.stringify(sale));
      await setDoc(doc(db, 'sales', sale.id), {
        ...payload,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
    } catch (error) {
      console.warn('Firebase saveFullSaleRecord fallback to local:', error);
    }
  },

  async deleteSaleRecord(saleId: string): Promise<void> {
    try {
      if (!saleId) return;
      await deleteDoc(doc(db, 'sales', saleId));
    } catch (error) {
      console.warn('Firebase deleteSaleRecord error:', error);
    }
  },

  // Save bank accounts / caisse state
  async saveBankBalances(balances: Record<string, number>): Promise<void> {
    try {
      await setDoc(doc(db, 'accounts', 'main_balances'), {
        balances,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.warn('Firebase saveBankBalances fallback to local:', error);
    }
  },

  // Save formula config
  async saveFormulaConfig(config: PurchaseFormulaConfig): Promise<void> {
    try {
      await setDoc(doc(db, 'settings', 'purchase_formula'), {
        ...config,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.warn('Firebase saveFormulaConfig fallback to local:', error);
    }
  },

  async saveCurrencyState(state: {
    currencyBalances?: Record<string, number>;
    goldCurrencyBalances?: Record<string, number>;
    currencyStockMovements?: CurrencyStockMovement[];
    goldCurrencyMovements?: CurrencyStockMovement[];
  }): Promise<void> {
    try {
      const payload = JSON.parse(
        JSON.stringify({
          ...state,
          updatedAt: new Date().toISOString(),
        })
      );
      await setDoc(doc(db, 'accounts', 'currency_state'), payload, { merge: true });
    } catch (error) {
      console.warn('Firebase saveCurrencyState fallback to local:', error);
    }
  },

  subscribeCurrencyState(
    onData: (state: {
      currencyBalances?: Record<string, number>;
      goldCurrencyBalances?: Record<string, number>;
      currencyStockMovements?: CurrencyStockMovement[];
      goldCurrencyMovements?: CurrencyStockMovement[];
      updatedAt?: string;
    } | null, fromCache: boolean) => void
  ): () => void {
    try {
      return onSnapshot(
        doc(db, 'accounts', 'currency_state'),
        { includeMetadataChanges: true },
        (docSnap) => {
          if (docSnap.exists()) {
            onData(
              docSnap.data() as {
                currencyBalances?: Record<string, number>;
                goldCurrencyBalances?: Record<string, number>;
                currencyStockMovements?: CurrencyStockMovement[];
                goldCurrencyMovements?: CurrencyStockMovement[];
                updatedAt?: string;
              },
              docSnap.metadata.fromCache
            );
          } else {
            onData(null, docSnap.metadata.fromCache);
          }
        },
        (error) => {
          console.warn('Firestore onSnapshot currency_state error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  // Listen to remote changes
  subscribeToPurchases(onData: (purchases: PurchaseRecord[], fromCache: boolean) => void): () => void {
    try {
      return onSnapshot(
        collection(db, 'purchases'),
        { includeMetadataChanges: true },
        (snapshot) => {
          const list: PurchaseRecord[] = [];
          snapshot.forEach((docSnap) => {
            list.push(docSnap.data() as PurchaseRecord);
          });
          list.sort((a, b) => new Date(b.purchasedAt).getTime() - new Date(a.purchasedAt).getTime());
          onData(list, snapshot.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot purchases error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  subscribeToStockMovements(onData: (movements: GoldStockMovement[], fromCache: boolean) => void): () => void {
    try {
      return onSnapshot(
        collection(db, 'stock_movements'),
        { includeMetadataChanges: true },
        (snapshot) => {
          const list: GoldStockMovement[] = [];
          snapshot.forEach((docSnap) => {
            list.push(docSnap.data() as GoldStockMovement);
          });
          list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
          onData(list, snapshot.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot stock_movements error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  subscribeToAccounts(onData: (balances: Record<string, number> | null, fromCache: boolean) => void): () => void {
    try {
      return onSnapshot(
        doc(db, 'accounts', 'main_balances'),
        { includeMetadataChanges: true },
        (docSnap) => {
          onData(
            docSnap.exists() ? docSnap.data().balances ?? null : null,
            docSnap.metadata.fromCache
          );
        },
        (error) => {
          console.warn('Firestore onSnapshot accounts error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  subscribeToFormulaConfig(onData: (config: PurchaseFormulaConfig | null, fromCache: boolean) => void): () => void {
    try {
      return onSnapshot(
        doc(db, 'settings', 'purchase_formula'),
        { includeMetadataChanges: true },
        (docSnap) => {
          onData(
            docSnap.exists() ? docSnap.data() as PurchaseFormulaConfig : null,
            docSnap.metadata.fromCache
          );
        },
        (error) => {
          console.warn('Firestore onSnapshot settings error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  async saveContact(contact: any) {
    try {
      const id = contact.id || contact.reference;
      if (!id) return;
      await setDoc(doc(db, 'contacts', id), JSON.parse(JSON.stringify(contact)), { merge: true });
    } catch (e) {
      console.error('Firestore saveContact error:', e);
    }
  },

  async deleteContact(contactIdOrRef: string): Promise<void> {
    try {
      if (!contactIdOrRef) return;
      await deleteDoc(doc(db, 'contacts', contactIdOrRef));
    } catch (e) {
      console.error('Firestore deleteContact error:', e);
    }
  },

  subscribeContacts(onUpdate: (items: any[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'contacts'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot contacts error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  async saveOperation(operation: any) {
    try {
      const id = operation.id;
      if (!id) return;
      await setDoc(doc(db, 'operations', id), JSON.parse(JSON.stringify(operation)), { merge: true });
    } catch (e) {
      console.error('Firestore saveOperation error:', e);
    }
  },

  async deleteOperation(operationId: string): Promise<void> {
    try {
      if (!operationId) return;
      await deleteDoc(doc(db, 'operations', operationId));
    } catch (e) {
      console.error('Firestore deleteOperation error:', e);
    }
  },

  subscribeOperations(onUpdate: (items: any[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'operations'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot operations error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  async saveCashDeletionRecord(record: CashDeletionRecord): Promise<void> {
    try {
      await setDoc(doc(db, 'cash_deletion_history', record.id), JSON.parse(JSON.stringify(record)));
    } catch (error) {
      console.error('Firestore saveCashDeletionRecord error:', error);
    }
  },

  subscribeCashDeletionHistory(
    onUpdate: (items: CashDeletionRecord[], fromCache: boolean) => void
  ) {
    try {
      return onSnapshot(
        collection(db, 'cash_deletion_history'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as CashDeletionRecord);
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot cash deletion history error:', error);
        }
      );
    } catch (error) {
      console.error('Firestore subscribeCashDeletionHistory error:', error);
      return () => {};
    }
  },

  subscribeSaleRecords(onUpdate: (items: any[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'sales'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot sales error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  async saveTask(task: any) {
    try {
      const id = task.id;
      if (!id) return;
      await setDoc(doc(db, 'tasks', id), JSON.parse(JSON.stringify(task)), { merge: true });
    } catch (e) {
      console.error('Firestore saveTask error:', e);
    }
  },

  async deleteTask(taskId: string) {
    try {
      if (!taskId) return;
      await deleteDoc(doc(db, 'tasks', taskId));
    } catch (error) {
      console.error('Firestore deleteTask error:', error);
    }
  },

  subscribeTasks(onUpdate: (items: any[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'tasks'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot tasks error:', error);
        }
      );
    } catch (e) {
      return () => {};
    }
  },

  async saveWhatsAppCampaign(campaign: any): Promise<void> {
    const id = String(campaign?.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `whatsapp_campaigns/${id}`;
    try {
      await setDoc(doc(db, 'whatsapp_campaigns', id), JSON.parse(JSON.stringify(campaign)), {
        merge: true,
      });
    } catch (error) {
      console.warn('Firestore saveWhatsAppCampaign warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  },

  async saveWhatsAppMessageLog(logEntry: any): Promise<void> {
    const id = String(logEntry?.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `whatsapp_logs/${id}`;
    try {
      await setDoc(doc(db, 'whatsapp_logs', id), JSON.parse(JSON.stringify(logEntry)), {
        merge: true,
      });
    } catch (error) {
      console.warn('Firestore saveWhatsAppMessageLog warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  },

  async saveWhatsAppAuditLog(auditEntry: any): Promise<void> {
    const id = String(auditEntry?.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `whatsapp_audit_logs/${id}`;
    try {
      await setDoc(doc(db, 'whatsapp_audit_logs', id), JSON.parse(JSON.stringify(auditEntry)));
    } catch (error) {
      console.warn('Firestore saveWhatsAppAuditLog warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    }
  },

  async savePartner(partner: Partner): Promise<void> {
    try {
      await setDoc(doc(db, 'partners', partner.id), JSON.parse(JSON.stringify(partner)));
    } catch (error) {
      console.error('Firestore savePartner error:', error);
    }
  },

  async deletePartner(partnerId: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'partners', partnerId));
    } catch (error) {
      console.error('Firestore deletePartner error:', error);
    }
  },

  subscribePartners(onUpdate: (items: Partner[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'partners'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...(d.data() as Partner), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => console.error('Firestore onSnapshot partners error:', error)
      );
    } catch (error) {
      console.error('Firestore subscribePartners error:', error);
      return () => {};
    }
  },

  async savePartnership(partnership: Partnership): Promise<void> {
    try {
      await setDoc(doc(db, 'partnerships', partnership.id), JSON.parse(JSON.stringify(partnership)));
    } catch (error) {
      console.error('Firestore savePartnership error:', error);
    }
  },

  async deletePartnership(partnershipId: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'partnerships', partnershipId));
    } catch (error) {
      console.error('Firestore deletePartnership error:', error);
    }
  },

  subscribePartnerships(onUpdate: (items: Partnership[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'partnerships'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...(d.data() as Partnership), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => console.error('Firestore onSnapshot partnerships error:', error)
      );
    } catch (error) {
      console.error('Firestore subscribePartnerships error:', error);
      return () => {};
    }
  },

  async savePartnershipCashMovement(movement: PartnershipCashMovement): Promise<void> {
    try {
      await setDoc(
        doc(db, 'partnership_cash_movements', movement.id),
        JSON.parse(JSON.stringify(movement))
      );
    } catch (error) {
      console.error('Firestore savePartnershipCashMovement error:', error);
    }
  },

  async deletePartnershipCashMovement(movementId: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'partnership_cash_movements', movementId));
    } catch (error) {
      console.error('Firestore deletePartnershipCashMovement error:', error);
    }
  },

  subscribePartnershipCashMovements(
    onUpdate: (items: PartnershipCashMovement[], fromCache: boolean) => void
  ) {
    try {
      return onSnapshot(
        collection(db, 'partnership_cash_movements'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({
            ...(d.data() as PartnershipCashMovement),
            id: d.id,
          }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => console.error('Firestore onSnapshot partnership cash movements error:', error)
      );
    } catch (error) {
      console.error('Firestore subscribePartnershipCashMovements error:', error);
      return () => {};
    }
  },

  async saveLoan(loan: PartnershipLoan): Promise<void> {
    try {
      await setDoc(doc(db, 'loans', loan.id), JSON.parse(JSON.stringify(loan)));
    } catch (error) {
      console.error('Firestore saveLoan error:', error);
    }
  },

  async deleteLoan(loanId: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'loans', loanId));
    } catch (error) {
      console.error('Firestore deleteLoan error:', error);
    }
  },

  subscribeLoans(onUpdate: (items: PartnershipLoan[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'loans'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => ({ ...(d.data() as PartnershipLoan), id: d.id }));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => console.error('Firestore onSnapshot loans error:', error)
      );
    } catch (error) {
      console.error('Firestore subscribeLoans error:', error);
      return () => {};
    }
  },

  async saveEmployee(employee: Employee): Promise<void> {
    const id = String(employee?.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `employees/${id}`;
    try {
      await setDoc(doc(db, 'employees', id), JSON.parse(JSON.stringify(employee)), { merge: true });
    } catch (error) {
      console.warn('Firestore saveEmployee warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  },

  async deleteEmployee(employeeId: string): Promise<void> {
    const id = String(employeeId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `employees/${id}`;
    try {
      await deleteDoc(doc(db, 'employees', id));
    } catch (error) {
      console.warn('Firestore deleteEmployee warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  },

  subscribeEmployees(onUpdate: (items: Employee[], fromCache: boolean) => void) {
    try {
      return onSnapshot(
        collection(db, 'employees'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs
            .map((d) => ({ ...(d.data() as Employee), id: d.id }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot employees warning:', error);
          if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
            handleFirestoreError(error, OperationType.LIST, 'employees');
          }
        }
      );
    } catch {
      return () => {};
    }
  },

  async saveSalaryPayment(payment: SalaryPaymentRecord): Promise<void> {
    const id = String(payment?.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `salary_payments/${id}`;
    try {
      await setDoc(doc(db, 'salary_payments', id), JSON.parse(JSON.stringify(payment)), {
        merge: true,
      });
    } catch (error) {
      console.warn('Firestore saveSalaryPayment warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  },

  async deleteSalaryPayment(paymentId: string): Promise<void> {
    const id = String(paymentId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!id) return;
    const path = `salary_payments/${id}`;
    try {
      await deleteDoc(doc(db, 'salary_payments', id));
    } catch (error) {
      console.warn('Firestore deleteSalaryPayment warning:', error);
      if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  },

  subscribeSalaryPayments(
    onUpdate: (items: SalaryPaymentRecord[], fromCache: boolean) => void
  ) {
    try {
      return onSnapshot(
        collection(db, 'salary_payments'),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs
            .map((d) => ({ ...(d.data() as SalaryPaymentRecord), id: d.id }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          onUpdate(items, snap.metadata.fromCache);
        },
        (error) => {
          console.warn('Firestore onSnapshot salary_payments warning:', error);
          if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
            handleFirestoreError(error, OperationType.LIST, 'salary_payments');
          }
        }
      );
    } catch {
      return () => {};
    }
  },
};
