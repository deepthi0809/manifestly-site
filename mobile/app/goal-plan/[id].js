import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View, StyleSheet } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Field, PageHeader } from '../../components/UI';
import { useStore } from '../../lib/useStore';
import { getGoalPlan, saveGoalPlan } from '../../lib/db';
import { colors, type } from '../../lib/theme';

const empty=(title='')=>({dreamStatement:title,why:'',currentSituation:'',resources:'',milestones:[],monthlyObjective:'',weeklyAction:'',dailyAction:'',reflection:''});
export default function GoalPlan(){const params=useLocalSearchParams(),goalId=Array.isArray(params.id)?params.id[0]:params.id,{state,refresh}=useStore(),[plan,setPlan]=useState(null),[milestones,setMilestones]=useState(''),[saving,setSaving]=useState(false);const goal=state?.goals.find(x=>String(x.id)===String(goalId));
 useEffect(()=>{if(state&&goalId)getGoalPlan(goalId,goal?.title||'').then(p=>{setPlan({...empty(goal?.title||''),...p});setMilestones((p.milestones||[]).join('\n'))})},[state?.goals?.length,goalId]);
 if(!state||!plan)return <SafeAreaView style={s.safe}><Text style={s.copy}>Opening your goal plan…</Text></SafeAreaView>;
 const change=(key,value)=>setPlan(p=>({...p,[key]:value}));
 const save=async()=>{setSaving(true);try{await saveGoalPlan(goalId,{...plan,milestones:milestones.split('\n').map(x=>x.trim()).filter(Boolean)});await refresh();Alert.alert('Plan saved','Your dream and next steps are saved together on this device.')}catch(e){Alert.alert('Could not save plan',e?.message||'Please try again.')}finally{setSaving(false)}};
 return <SafeAreaView style={s.safe} edges={['top','left','right']}><Text onPress={()=>router.back()} style={s.back}>‹  Back to dream goals</Text><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}><PageHeader eyebrow="DREAM IT. UNDERSTAND IT. BUILD IT." title="Dream-to-reality plan" subtitle="Your dream can stay meaningful while you choose one practical step at a time."/><View style={s.context}><Text style={s.contextTitle}>{goal?.title||plan.dreamStatement||'Your goal'}</Text><Text style={s.copy}>No perfect plan is needed. Leave a field blank and return whenever you want.</Text></View>
 <Field label="Dream statement" value={plan.dreamStatement} onChangeText={v=>change('dreamStatement',v)} placeholder="What are you hoping to build?" multiline/>
 <Field label="Why this goal matters to me" value={plan.why} onChangeText={v=>change('why',v)} placeholder="What makes this important in your life?" multiline/>
 <Field label="My current situation" value={plan.currentSituation} onChangeText={v=>change('currentSituation',v)} placeholder="Where am I starting from today?" multiline/>
 <Field label="Skills or resources I may need" value={plan.resources} onChangeText={v=>change('resources',v)} placeholder="People, skills, time, information, or support…" multiline/>
 <Field label="Long-term milestones (one per line)" value={milestones} onChangeText={setMilestones} placeholder="A first milestone…" multiline/>
 <Field label="This month’s objective" value={plan.monthlyObjective} onChangeText={v=>change('monthlyObjective',v)} placeholder="One meaningful outcome for this month…" multiline/>
 <Field label="A step I can take this week" value={plan.weeklyAction} onChangeText={v=>change('weeklyAction',v)} placeholder="A practical, manageable step…" multiline/>
 <Field label="A small action for today" value={plan.dailyAction} onChangeText={v=>change('dailyAction',v)} placeholder="Something I can begin today…" multiline/>
 <Field label="Progress reflection" value={plan.reflection} onChangeText={v=>change('reflection',v)} placeholder="What have I learned or noticed so far?" multiline/>
 <Button title={saving?'Saving…':'Save my plan'} primary onPress={save}/>
 </ScrollView></SafeAreaView>
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:colors.ivory},back:{paddingHorizontal:18,paddingTop:8,color:colors.gold,fontWeight:'600'},page:{padding:18,paddingBottom:42},context:{backgroundColor:colors.blush,padding:16,borderRadius:14,marginBottom:8},contextTitle:{fontFamily:type.display,fontSize:19,color:colors.plum,marginBottom:4},copy:{fontSize:13,lineHeight:20,color:colors.muted}});
