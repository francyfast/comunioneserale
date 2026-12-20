import { getApp, getApps, initializeApp } from 'firebase/app';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { FirestoreErrorInfo, OperationType } from './models';

// Manual Firebase configuration provided by the user for project 'primacomunioneserale'
const firebaseConfig = {
  apiKey: 'AIzaSyDL1_1FHgcqjJ8RCCFi4oHFzl0H9bExD1w',
  authDomain: 'primacomunioneserale.firebaseapp.com',
  projectId: 'primacomunioneserale',
  storageBucket: 'primacomunioneserale.firebasestorage.app',
  messagingSenderId: '331126410952',
  appId: '1:331126410952:web:f1a48bbe15ba718fcd5ffd',
  firestoreDatabaseId: 'comunionedb',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: null,
      email: null,
      emailVerified: null,
      isAnonymous: null,
      tenantId: null,
      providerInfo: [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
