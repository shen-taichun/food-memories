import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = Object.freeze({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
});

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const studentApp = getApps().some((item) => item.name === "student")
  ? getApp("student")
  : initializeApp(firebaseConfig, "student");
const studentAuth = getAuth(studentApp);
const studentDb = getFirestore(studentApp);

window.foodMemoriesFirebase = Object.freeze({ app, auth, db, studentApp, studentAuth, studentDb });
window.dispatchEvent(new CustomEvent("food-memories:firebase-ready"));

export { app, auth, db, studentApp, studentAuth, studentDb };


