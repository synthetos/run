// A binding call cannot be cancelled. Ignore any answer after the deadline.
export async function withinSecond<T>(reply:Promise<T>):Promise<T|undefined> {
  let timer:ReturnType<typeof setTimeout> | undefined;
  const timeout=new Promise<undefined>(resolve=>{
    timer=setTimeout(()=>resolve(undefined),1000);
  });
  try {
    return await Promise.race([reply,timeout]);
  } finally {
    clearTimeout(timer);
  }
}
