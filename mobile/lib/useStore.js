import { useCallback, useEffect, useState } from 'react';
import { getSnapshot } from './db';

export function useStore(){
  const [state,setState]=useState(null),[error,setError]=useState('');
  const refresh=useCallback(async()=>{try{setState(await getSnapshot());setError('')}catch(e){setError(e?.message||'Could not open your journal')}} ,[]);
  useEffect(()=>{refresh()},[refresh]);
  return {state,error,refresh};
}
