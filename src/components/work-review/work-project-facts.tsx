"use client";
import Link from "next/link";
import {useState} from "react";
import {ProductState} from "@/components/product-system/product-primitives";
import type {WorkAgentProjectView} from "@/lib/domain/work-agent";
import styles from "./work-review.module.css";
import local from "./work-agent.module.css";
const states={open:"未关闭",active:"当前有效",suspended:"已暂停",withdrawn:"已撤回",resolved:"已解决",unknown:"待核实"};
const attentionStates={open:"待办未完成",waiting:"等待他人",unresolved:"问题未解决",no_follow_up:"缺少后续记录",needs_review:"需要核实",source_invalid:"依据失效",suggestion:"Agent 建议，待确认"};
const bases={record:"记录事实",confirmed_relation:"已确认关系",needs_verification:"需用户核实",agent_suggestion:"Agent 关联建议"};
export function ProjectFacts({data,busy,onSource,onRetract,onTask,initialFilter}:{initialFilter?:string;data:WorkAgentProjectView;busy:boolean;onSource:(id:string)=>void;onRetract:(id:string)=>void;onTask:(id:string)=>void}){
  const [filter,setFilter]=useState(initialFilter??"all");
  const items=data.openLoops.filter(item=>filter==="all"||filter==="waiting"&&(item.status==="waiting"||item.waitingForOther)||filter==="review"&&["needs_review","source_invalid","suggestion","no_follow_up"].includes(item.status));
  return <>
    <section id="work-timeline" aria-labelledby="work-timeline-title"><h2 id="work-timeline-title">决策时间线</h2>
      <p>只有已确认关系会改变项目当前状态。提议保留为候选，历史会议事实不被改写。</p>
      {!data.threads.length?<ProductState title="尚未建立持续关系" description="下方可查看已有的已确认会议事实。记录不足以还原完整变化过程，不推定哪个历史决定仍然有效。" tone="empty"/>:data.threads.map(thread=>{
        const current=thread.events.flatMap(e=>e.sources).find(s=>s.findingId===thread.currentFindingId);
        return <article className={local.thread} key={thread.id}><h3>{thread.title} · {thread.kind==="work"&&thread.state==="open"?"工作记录":thread.kind==="question"&&thread.state==="open"?"问题未解决":states[thread.state]}</h3>
          {current?<p>当前决定：{current.body}</p>:null}
          {thread.state==="unknown"?<p>依据失效或关联已撤回；不会自动恢复旧决定。</p>:null}
          {thread.linkedTodos.map(todo=><p key={todo.id}>关联待办：{todo.title} · {todo.status==="completed"?"已完成":"未完成"}</p>)}
          {thread.kind==="question"&&thread.state==="open"&&thread.linkedTodos.some(t=>t.status==="completed")?<p>关联待办已完成，独立问题仍未解决；需要明确的解决依据和确认关系。</p>:null}
        </article>;
      })}
      {!data.timeline.length?<ProductState title="还没有可展示的历史" description="关联会议并确认结果后，这里会显示会议事实与已保存的关系。" tone="empty"/>:
      <details data-archive-entry="timeline" className={local.historyDetails}><summary>查看历史与来源（{data.timeline.length} 条）</summary>
        <p className={local.notice}>按会议日期展示；同日记录的排列不表示已确认先后。未建立关系的事实不代表当前仍有效。撤回错误关联按操作日期保留。</p>
        <ol className={local.timeline}>{data.timeline.map(item=><li key={item.id}>
          <details data-archive-entry={"event:"+item.id}><summary><time>{item.date}</time> · {item.label} · {item.title}{item.status==="source_invalid"?" · 依据失效":null}</summary>
            <p>{item.text}</p>
            <div className={local.actions}>{item.sources.map(source=><button type="button" className={styles.sourceButton} key={source.findingId} onClick={()=>onSource(source.findingId)}>查看原文 · {source.meetingTitle} · {source.meetingDate}</button>)}</div>
            {item.canRetract&&item.eventId?<button type="button" className={styles.secondaryButton} disabled={busy} onClick={()=>onRetract(item.eventId!)}>撤回错误关联</button>:null}
          </details>
        </li>)}</ol>
      </details>}
    </section>
    <section id="work-radar" aria-labelledby="work-radar-title"><h2 id="work-radar-title">未闭环事项雷达</h2>
      <p>依据当前项目的已确认记录。没有后续记录不证明现实中未处理；待办完成与独立问题解决分别判断。</p>
      <div className={local.actions} aria-label="筛选未闭环事项">{[["all","全部"],["waiting","等待他人"],["review","需要核实或确认"]].map(([value,label])=><button type="button" key={value} className={styles.secondaryButton} data-loop-filter={value} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}</button>)}</div>
      {!items.length?<ProductState title={data.openLoops.length?"此分类暂无事项":"暂未发现需要关注的记录"} description="这只反映项目中已记录的状态，不代表现实中所有工作均已完成。" tone="empty"/>:
      <ul className={local.radar}>{items.map(item=><li key={item.id}><details data-archive-entry={"loop:"+item.id}>
        <summary><strong>{item.title}</strong> · {attentionStates[item.status]}{item.waitingForOther?" · 含等待他人事项":""} <small>（{bases[item.basis]}）</small></summary>
        <p>{item.text}</p><ul>{item.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul>
        {item.linkedTodos.map(todo=><p key={todo.id}>关联待办：{todo.title} · {todo.status==="completed"?"已完成":"未完成"}</p>)}
        <div className={local.actions}>{item.sources.map(source=><button type="button" className={styles.sourceButton} key={source.findingId} onClick={()=>onSource(source.findingId)}>查看依据 · {source.meetingTitle} · {source.meetingDate}</button>)}
          {item.todoId||item.linkedTodos.length?<Link href="/work-review/todos">打开待办页</Link>:null}
          {item.taskId?<button type="button" className={styles.secondaryButton} onClick={()=>onTask(item.taskId!)}>查看待确认比较</button>:null}
        </div>
      </details></li>)}</ul>}
    </section>
  </>;
}
