import React, { useEffect, useRef, useState } from 'react';
import { Stack, router, useSegments } from 'expo-router';
import { ActivityIndicator, SafeAreaView, Text } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { db } from '../lib/db';
import { prepareFirstLaunch } from '../lib/account';
import { colors } from '../lib/theme';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

Notifications.setNotificationHandler({handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:false,shouldSetBadge:false})});

export default function RootLayout(){
  const [ready,setReady]=useState(false),[error,setError]=useState(''),[profile,setProfile]=useState(undefined);const segments=useSegments(),initialRouteDone=useRef(false);
  useEffect(()=>{Promise.all([db(),...(Platform.OS==='android'?[Notifications.setNotificationChannelAsync('daily-reminders',{name:'Daily reminders',importance:Notifications.AndroidImportance.DEFAULT,lightColor:colors.gold})]:[])]).then(()=>prepareFirstLaunch()).then(p=>{setProfile(p);setReady(true)}).catch(e=>setError(e?.message||'Could not initialize local storage'))},[]);
  useEffect(()=>{if(!ready||initialRouteDone.current||!segments.length)return;const route=segments[0];if(profile?.mode==='signedOut'){if(route!=='welcome')router.replace('/welcome')}else if(!profile&&route!=='welcome')router.replace('/welcome');else if(profile&&(route==='welcome'||route==='onboarding'))router.replace('/(tabs)');initialRouteDone.current=true},[ready,profile,segments]);
  if(!ready)return <SafeAreaView style={{flex:1,backgroundColor:colors.ivory,alignItems:'center',justifyContent:'center'}}><StatusBar style="dark"/><ActivityIndicator color={colors.gold}/><Text style={{color:colors.plum,marginTop:12}}>{error||'Opening your space…'}</Text></SafeAreaView>;
  return <SafeAreaProvider><StatusBar style="dark" backgroundColor={colors.ivory}/><Stack screenOptions={{headerShown:false,contentStyle:{backgroundColor:colors.ivory}}}><Stack.Screen name="welcome"/><Stack.Screen name="onboarding"/><Stack.Screen name="privacy"/><Stack.Screen name="(tabs)"/><Stack.Screen name="journey/index" options={{presentation:'card'}}/><Stack.Screen name="goal-plan/[id]" options={{presentation:'card'}}/><Stack.Screen name="module/[name]" options={{presentation:'card'}}/><Stack.Screen name="play/index" options={{presentation:'card'}}/><Stack.Screen name="play/[game]" options={{presentation:'card'}}/></Stack></SafeAreaProvider>;
}
