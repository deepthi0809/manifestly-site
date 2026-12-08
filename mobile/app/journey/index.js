import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Field, PageHeader, Row } from '../../components/UI';
import { useStore } from '../../lib/useStore';
import { colors, type } from '../../lib/theme';
import { saveBloomSession, saveMoodCheckin, saveItem } from '../../lib/db';

const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const durations=[2,5,10,15];
const moods=['Calm','Hopeful','Joyful','Tired','Anxious','Mixed','Not sure'];
const stages=[
 {title:'Emotional check-in',eyebrow:'NOTICE HOW YOU FEEL',prompt:'What feeling is present for you right now?',field:'moodNote',placeholder:'Anything else you want to name? (optional)'},
 {title:'Guided reflection',eyebrow:'UNDERSTAND THE DREAM',prompt:'What matters to you about the life you are growing toward?',field:'reflection',placeholder:'A few words are enough…'},
 {title:'Visualisation',eyebrow:'MAKE ROOM TO IMAGINE',prompt:'Picture one ordinary moment in the life you are building. What do you notice?',field:'visualisation',placeholder:'A detail, a feeling, a place…'},
 {title:'One practical action',eyebrow:'BUILD ONE SMALL STEP',prompt:'What is one kind, realistic action you can take today?',field:'action',placeholder:'Keep it small enough to begin…'},
 {title:'Gratitude',eyebrow:'NOTICE WHAT IS HERE',prompt:'What is one thing you appreciate in this moment?',field:'gratitude',placeholder:'Big or small, it all counts…'},
 {title:'End-of-day reflection',eyebrow:'CLOSE WITH KINDNESS',prompt:'What would you like to remember about today?',field:'endReflection',placeholder:'You can be proud of showing up…'},
];
function freshSession(duration){const now=new Date().toISOString();return {id:`${today()}-${Date.now()}`,date:today(),duration,currentStage:0,answers:{},completedStages:[],skippedStages:[],status:'in_progress',startedAt:now,updatedAt:now,completedAt:null}}

export default function BloomJourney(){const {state,refresh}=useStore(),[session,setSession]=useState(null),[duration,setDuration]=useState(5),[saving,setSaving]=useState(false);
 useEffect(()=>{if(!state)return;const active=state.bloomJourney?.find(x=>x.status==='in_progress');if(active){setSession(active);setDuration(active.duration||5)}else setSession(null)},[state]);
 if(!state)return <SafeAreaView style={s.safe}><Text style={s.loading}>Opening your journey…</Text></SafeAreaView>;
 const persist=async next=>{setSaving(true);try{await saveBloomSession(next);if(next.answers?.mood)await saveMoodCheckin({id:`${next.id}-mood`,date:next.date,mood:next.answers.mood,note:next.answers.moodNote||''});setSession(next);await refresh()}catch(e){Alert.alert('Could not save yet',e?.message||'Your step has not been saved. Please try again.')}finally{setSaving(false)}};
 const start=async()=>{const next=freshSession(duration);await persist(next)};
 const stage=session?stages[session.currentStage]:null;
 const update=(key,value)=>setSession(prev=>({...prev,answers:{...prev.answers,[key]:value}}));
 const goStage=async index=>{if(!session)return;const next={...session,currentStage:index};await persist(next)};
 const saveForLater=async()=>{if(!session)return;await persist({...session,status:'in_progress'})};
 const nextStage=async()=>{if(!session)return;const completed=[...new Set([...session.completedStages,session.currentStage])];if(session.currentStage===stages.length-1){const next={...session,completedStages:completed,status:'completed',completedAt:new Date().toISOString()};await persist(next);Alert.alert('Journey saved','Thank you for making room for yourself today. You can return to your notes whenever you like.');return}await persist({...session,completedStages:completed,currentStage:session.currentStage+1})};
 const skip=async()=>{if(!session)return;const skipped=[...new Set([...session.skippedStages,session.currentStage])];const nextIndex=Math.min(session.currentStage+1,stages.length-1);await persist({...session,skippedStages:skipped,currentStage:nextIndex})};
 const keepGratitude=async()=>{if(!session?.answers.gratitude?.trim())return Alert.alert('Add a gratitude note first','Write a few words about what you appreciate.');await saveItem('gratitude',{id:`${session.id}-gratitude`,title:'A Bloom Journey moment',text:session.answers.gratitude,date:session.date,category:'Personal'});await refresh();Alert.alert('Saved to gratitude','This moment is now in your Gratitude journal.')};
 const pastSessions=state.bloomJourney||[],completed=pastSessions.find(x=>x.status==='completed');
 return <SafeAreaView style={s.safe} edges={['top','left','right']}><View style={s.top}><Text onPress={()=>router.back()} style={s.back}>‹  Back</Text><Text style={s.brand}>THE BLOOM JOURNEY</Text></View><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
  <PageHeader eyebrow="DREAM IT. UNDERSTAND IT. BUILD IT." title="A little space to grow" subtitle="A gentle guided experience. Skip a step, pause, or come back later. There is nothing to catch up on."/>
  {!session?<>
   {completed?<Card style={s.returnCard}><Text style={s.sectionTitle}>Your last journey is here</Text><Text style={s.copy}>You can revisit it any time. Start a new check-in when you feel ready.</Text></Card>:null}
   <Card><Text style={s.sectionTitle}>Choose the time you have today</Text><Text style={s.copy}>These are gentle pacing options, not a timer or a target.</Text><View style={s.options}>{durations.map(m=><Pressable key={m} onPress={()=>setDuration(m)} style={[s.option,duration===m&&s.optionSelected]}><Text style={[s.optionText,duration===m&&s.optionSelectedText]}>{m} min</Text></Pressable>)}</View><Button title="Begin gently" primary onPress={start}/></Card>
  </>:<>
   <Card style={s.progressCard}><Text style={s.copy}>A {session.duration}-minute guided pace · saved on this device</Text><Text style={s.progressText}>{session.completedStages.length} steps saved so far · return whenever you need</Text><View style={s.stageNav}>{stages.map((item,i)=>{const isDone=session.completedStages.includes(i),isSkipped=session.skippedStages.includes(i);return <Pressable key={item.title} onPress={()=>goStage(i)} style={[s.stageChip,session.currentStage===i&&s.stageChipActive]}><Text style={[s.stageChipText,session.currentStage===i&&s.stageChipTextActive]}>{i+1}{isDone?' ✓':isSkipped?' ·':''}</Text></Pressable>})}</View></Card>
   {stage?<Card><Text style={s.eyebrow}>{stage.eyebrow}</Text><Text style={s.stageTitle}>{stage.title}</Text><Text style={s.prompt}>{stage.prompt}</Text>
    {session.currentStage===0?<><View style={s.moods}>{moods.map(m=><Pressable key={m} onPress={()=>update('mood',m)} style={[s.mood,session.answers.mood===m&&s.moodActive]}><Text style={[s.moodText,session.answers.mood===m&&s.moodTextActive]}>{m}</Text></Pressable>)}</View><Field label="A note to yourself (optional)" value={session.answers.moodNote||''} onChangeText={v=>update('moodNote',v)} placeholder={stage.placeholder} multiline/></>:<Field label={stage.prompt} value={session.answers[stage.field]||''} onChangeText={v=>update(stage.field,v)} placeholder={stage.placeholder} multiline/>}
    {session.currentStage===4?<Button title="Also save in Gratitude journal" onPress={keepGratitude}/>:null}
    <Text style={s.reassurance}>A few words—or simply being here—is enough.</Text>
    <Row style={s.actions}><Button title="Save for later" onPress={saveForLater}/><Button title={session.currentStage===5?'Finish for today':'Save & continue'} primary onPress={nextStage}/></Row>
    <Button title="Skip this step" small onPress={skip}/>
   </Card>:null}
   <Text style={s.footer}>Your progress stays on this device. Come back at your own pace.</Text>
  </>}
 </ScrollView></SafeAreaView>
}

const s=StyleSheet.create({safe:{flex:1,backgroundColor:colors.ivory},top:{paddingHorizontal:18,paddingTop:6,paddingBottom:4,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},back:{fontSize:14,color:colors.gold,fontWeight:'600'},brand:{fontSize:10,letterSpacing:1.2,color:colors.gold,fontWeight:'700'},page:{padding:18,paddingTop:10,paddingBottom:40},loading:{color:colors.plum},returnCard:{backgroundColor:colors.blush},sectionTitle:{fontFamily:type.display,fontSize:20,color:colors.plum,marginBottom:6},copy:{fontSize:13,lineHeight:20,color:colors.muted},options:{flexDirection:'row',gap:8,marginVertical:15},option:{paddingVertical:10,paddingHorizontal:13,borderRadius:20,backgroundColor:colors.lilac},optionSelected:{backgroundColor:colors.gold},optionText:{fontSize:13,color:colors.plum,fontWeight:'600'},optionSelectedText:{color:'#fff'},progressCard:{backgroundColor:colors.blush},progressText:{fontSize:12,color:colors.plum,marginTop:5},stageNav:{flexDirection:'row',gap:7,marginTop:12},stageChip:{width:34,height:34,borderRadius:17,backgroundColor:colors.ivory,alignItems:'center',justifyContent:'center'},stageChipActive:{backgroundColor:colors.gold},stageChipText:{fontSize:12,color:colors.plum,fontWeight:'700'},stageChipTextActive:{color:'#fff'},eyebrow:{fontSize:10,letterSpacing:1.5,color:colors.gold,fontWeight:'700'},stageTitle:{fontFamily:type.display,fontSize:25,color:colors.plum,marginTop:5},prompt:{fontSize:15,lineHeight:23,color:colors.ink,marginTop:11,marginBottom:7},moods:{flexDirection:'row',flexWrap:'wrap',gap:8,marginVertical:12},mood:{backgroundColor:colors.lilac,borderRadius:20,paddingHorizontal:12,paddingVertical:9},moodActive:{backgroundColor:colors.gold},moodText:{color:colors.plum,fontSize:12},moodTextActive:{color:'#fff'},reassurance:{fontSize:12,color:colors.muted,marginTop:5,marginBottom:10},actions:{justifyContent:'space-between'},footer:{fontSize:11,color:colors.muted,textAlign:'center',marginTop:8}});
