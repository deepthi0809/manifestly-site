import React, { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { colors } from '../../lib/theme';

const labels={index:['⌂','Home'],journal:['✎','Journal'],manifest:['☼','Manifest'],explore:['✧','Explore'],profile:['☾','Profile']};
export default function TabLayout(){const [initial,setInitial]=useState(null);useEffect(()=>{AsyncStorage.getItem('manifestly:last-tab').then(v=>setInitial(['index','journal','manifest','explore','profile'].includes(v)?v:'index')).catch(()=>setInitial('index'))},[]);if(!initial)return <View style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.ivory}}><Text style={{color:colors.plum}}>Opening your space…</Text></View>;return <SafeAreaView edges={['top']} style={{flex:1,backgroundColor:colors.ivory}}><Tabs initialRouteName={initial} screenListeners={({route})=>({focus:()=>AsyncStorage.setItem('manifestly:last-tab',route.name).catch(()=>{})})} screenOptions={{headerShown:false,tabBarActiveTintColor:colors.gold,tabBarInactiveTintColor:'#958985',tabBarStyle:{height:66,paddingTop:7,paddingBottom:8,backgroundColor:colors.ivory,borderTopColor:colors.line},tabBarLabelStyle:{fontSize:10,fontWeight:'600'},tabBarIcon:()=>null}}>
  {Object.entries(labels).map(([name,[icon,label]])=><Tabs.Screen key={name} name={name} options={{title:label,tabBarLabel:label,tabBarIcon:()=>null,tabBarLabel:({color})=><TabLabel icon={icon} label={label} color={color}/>}}/>)}
 </Tabs></SafeAreaView>}
function TabLabel({icon,label,color}){return <View style={{alignItems:'center',gap:1}}><Text style={{fontSize:17,color,lineHeight:20}}>{icon}</Text><Text style={{fontSize:10,fontWeight:'600',color}}>{label}</Text></View>}
