// Shared sync settings. Same Firebase project as the Trip Planner.
//
// This config is not a secret: it only says which Firebase project the app talks
// to. Who can read and change a household is controlled by the Firestore rules
// (travel-planner/firestore.rules, "households" section), which must be published
// in the Firebase console (Firestore → Rules).
// Set this to null to keep everything on each device only.

export const firebaseConfig = {
  apiKey: 'AIzaSyD7PAeOqFAAbRburPk03HOabYyPoHkdioU',
  authDomain: 'my-travel-planner-57cef.firebaseapp.com',
  projectId: 'my-travel-planner-57cef',
  storageBucket: 'my-travel-planner-57cef.firebasestorage.app',
  messagingSenderId: '1045650920939',
  appId: '1:1045650920939:web:e28677a28672473abc35ae',
};
