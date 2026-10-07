'use server';

import { redirect } from 'next/navigation';

import { endSession } from '@/lib/session';

/** Revokes the refresh token at the API, then clears this app's cookie. */
export async function signOut(): Promise<void> {
  await endSession();
  redirect('/login');
}
