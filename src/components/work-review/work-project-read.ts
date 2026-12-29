"use client";

import {sessionFetch} from "@/lib/client/session-change";
import {useCallback, useEffect, useRef, useState} from "react";

export class ProjectRequestError extends Error {
  constructor(readonly status:number, message:string) {super(message);}
}

export async function projectRequest<T>(url:string, method="GET", body?:unknown, signal?:AbortSignal):Promise<T> {
  const response=await sessionFetch(url,{method, credentials:"same-origin", cache:"no-store", signal,
    ...(body===undefined ? {} : {headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)})}).catch(error=>{
      if(signal?.aborted)throw error;
      throw new ProjectRequestError(0,method==="GET"?"暂时无法读取，请重试。":"未收到操作回执，请重新读取结果后再试。");
    });
  if (response.ok) return response.json() as Promise<T>;
  const detail=await response.json().catch(()=>null);
  const message=response.status===404 || response.status===403 || response.status===401 ? "项目或来源不可用，请重新核对访问权限和项目关联。"
    : response.status===409 ? detail?.message ?? "会议、待办或任务状态已变化。请刷新并重新核对预览。"
    : "暂时无法完成操作，请重新读取后再试。";
  throw new ProjectRequestError(response.status,message);
}

// Each new read supersedes the preceding poll, switch or retry for this resource.
export function useProjectRead<T>(url:string) {
  const [data,setData]=useState<T|null>(null);
  const [error,setError]=useState<string|null>(null);
  const read=useRef<AbortController|null>(null);
  const reload=useCallback(async()=>{
    read.current?.abort();
    const controller=new AbortController();
    read.current=controller;
    try {
      const value=await projectRequest<T>(url,"GET",undefined,controller.signal);
      if (!controller.signal.aborted) {setData(value);setError(null);}
    } catch (e) {
      if (!controller.signal.aborted) {
        if (e instanceof ProjectRequestError && [401,403,404,410].includes(e.status)) setData(null);
        setError(e instanceof ProjectRequestError ? e.message : "读取失败，请重新读取。");
      }
    }
  },[url]);
  useEffect(()=>{void reload();return ()=>read.current?.abort();},[reload]);
  return {data,error,reload};
}
