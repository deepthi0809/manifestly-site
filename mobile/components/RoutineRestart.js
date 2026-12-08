import React from 'react';
import { Switch, Text, View, StyleSheet } from 'react-native';
import { Button, Card, Row } from './UI';
import { colors, type } from '../lib/theme';

const options=[2,5,10,15];
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
export function RoutineRestart({state,summary,onPause,onDuration,onTask}){
 const pref=state.routinePreferences||{paused:false,duration:5},all=Object.entries({Morning:['Read my affirmations','Visualise my dream life','Write my daily intention','Practice gratitude'],Afternoon:['Complete my 369 writing','Review my goals','Take one practical action towards a goal'],Night:['Write gratitude entries','Complete the 369 method','Write a scripting entry','Reflect on the day']}).flatMap(([part,items])=>items.map((label,i)=>({part,label,key:`${part}${i}`})));
 const count=pref.duration===2?1:pref.duration===5?3:pref.duration===10?6:all.length;
 const last=summary?.lastPracticeDate,showWelcome=!!last&&last<today()&&!pref.paused;
 return <>
  <Card style={s.intro}><Text style={s.title}>{pref.paused?'Your routine is paused':'A rhythm that can flex with you'}</Text><Text style={s.copy}>{pref.paused?'Your past progress is still here. Resume whenever it feels right.':'No streaks and nothing to catch up on. Choose a pace that fits the day you have.'}</Text><Row><Text style={s.switchLabel}>{pref.paused?'Paused':'Routine active'}</Text><Switch value={!pref.paused} onValueChange={v=>onPause(!v)} trackColor={{true:colors.gold}} accessibilityLabel="Pause or resume routine"/></Row></Card>
  {showWelcome?<Card style={s.welcome}><Text style={s.welcomeTitle}>Welcome back.</Text><Text style={s.copy}>You don’t need to catch up. Let’s start with one small thing today.</Text></Card>:null}
  <Card><Text style={s.title}>Your gentle pace</Text><Text style={s.copy}>Shorter is always okay. These are suggested time ranges, not targets.</Text><View style={s.options}>{options.map(minutes=><Button key={minutes} title={`${minutes} min`} small primary={pref.duration===minutes} onPress={()=>onDuration(minutes)}/>)}</View></Card>
  <View style={s.metrics}><Card style={s.metric}><Text style={s.number}>{summary?.weekDays||0}</Text><Text style={s.metricLabel}>days you practiced this week</Text></Card><Card style={s.metric}><Text style={s.number}>{summary?.monthDays||0}</Text><Text style={s.metricLabel}>days you practiced this month</Text></Card></View>
  <Text style={s.support}>Each day stands on its own. Your progress is here whenever you want to return.</Text>
  {!pref.paused?all.slice(0,count).map(task=>{const checked=!!state.routines[`${today()}${task.key}`];return <Card key={task.key} style={s.task}><View style={{flex:1}}><Text style={s.part}>{task.part}</Text><Text style={s.copy}>{task.label}</Text></View><Switch value={checked} onValueChange={v=>onTask(task.key,v)} trackColor={{true:colors.gold}}/></Card>}):<Button title="Resume routine when ready" primary onPress={()=>onPause(false)}/>}
 </>;
}
const s=StyleSheet.create({intro:{backgroundColor:colors.blush},title:{fontFamily:type.display,fontSize:20,color:colors.plum,marginBottom:6},copy:{fontSize:13,lineHeight:20,color:colors.muted},switchLabel:{fontSize:12,fontWeight:'700',color:colors.plum,flex:1},welcome:{borderColor:colors.rose,backgroundColor:colors.ivory},welcomeTitle:{fontFamily:type.display,fontSize:20,color:colors.plum},options:{flexDirection:'row',flexWrap:'wrap',gap:7,marginTop:10},metrics:{flexDirection:'row',gap:8},metric:{flex:1,padding:13},number:{fontFamily:type.display,fontSize:27,color:colors.gold},metricLabel:{fontSize:11,color:colors.muted,lineHeight:16},support:{fontSize:12,color:colors.muted,lineHeight:18,marginBottom:10},task:{flexDirection:'row',alignItems:'center',gap:10},part:{fontSize:10,letterSpacing:1.2,textTransform:'uppercase',color:colors.gold,fontWeight:'700',marginBottom:3}});
