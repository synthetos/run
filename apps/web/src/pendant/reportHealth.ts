// One bit for this page's diagnostic bundle. Never retain report contents.
let rejected=false;
export function noteInvalidReport(){rejected=true;}
export function invalidReportSeen(){return rejected;}
