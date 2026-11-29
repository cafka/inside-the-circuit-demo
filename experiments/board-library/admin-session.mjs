import {initializeApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut} from 'firebase/auth';

// This session is only for catalog administration; it does not change AI routing.
let auth;
export async function signInAdministrator(config){
 if(!config?.firebase)throw Error('admin_not_configured');
 auth??=initializeAuth(initializeApp(config.firebase,'itc-catalog-administration'),{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
 const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
 const result=await signInWithPopup(auth,provider);
 return result.user.email;
}
export async function administratorToken(){if(!auth?.currentUser)throw Error('admin_sign_in_required');return auth.currentUser.getIdToken();}
export async function signOutAdministrator(){if(auth)await signOut(auth);}
