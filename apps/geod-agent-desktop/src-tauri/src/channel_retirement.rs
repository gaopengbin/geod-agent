//! Explicit operator-approved retirements. Never fail over arbitrary personal
//! channels, live turns, billing receipts, conversation history or GIS jobs.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(crate) const LUNA_CHANNEL: &str = "sponsor:community-vectorport-20261012";
pub(crate) const NOTICE: &str = "Luna 赞助渠道已停用，已自动切换到 DeepSeek。已确认参数和任务进度已保留；后续模型调用使用 GeoD 托管额度。";
const POLICY: &str = "retired-luna-20261106";

pub(crate) fn retired(channel: &str) -> bool { channel == LUNA_CHANNEL }

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS channel_migrations(owner TEXT,conversation TEXT,policy TEXT,previous_channel TEXT,previous_model TEXT,created_at TEXT,acknowledged INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,conversation,policy));")
}

pub(crate) fn migrate(db: &Connection, owner: &str) -> rusqlite::Result<usize> {
    let tx=db.unchecked_transaction()?;
    tx.execute("INSERT OR IGNORE INTO channel_migrations(owner,conversation,policy,previous_channel,previous_model,created_at) SELECT owner,conversation,?1,channel,model,?2 FROM selections WHERE owner=?3 AND channel=?4",params![POLICY,chrono::Utc::now().to_rfc3339(),owner,LUNA_CHANNEL])?;
    let changed=tx.execute("UPDATE selections SET channel='hosted',model='hosted' WHERE owner=? AND channel=?",params![owner,LUNA_CHANNEL])?;
    tx.commit()?;
    Ok(changed)
}

/// Saved schedules/subtasks may hold an immutable route from the old campaign.
/// Redirect only the next invocation, without editing the saved task or its run.
pub(crate) fn record_route(db:&Connection, owner:&str, conversation:&str, model:&str)->rusqlite::Result<()> {
    let tx=db.unchecked_transaction()?;
    tx.execute("INSERT OR IGNORE INTO channel_migrations(owner,conversation,policy,previous_channel,previous_model,created_at) VALUES(?,?,?,?,?,?)",params![owner,conversation,POLICY,LUNA_CHANNEL,model,chrono::Utc::now().to_rfc3339()])?;
    // An explicitly supplied old snapshot must not replace a newer personal selection.
    tx.execute("INSERT INTO selections VALUES(?,?,'hosted','hosted') ON CONFLICT(owner,conversation) DO UPDATE SET channel='hosted',model='hosted' WHERE selections.channel=?",params![owner,conversation,LUNA_CHANNEL])?;
    tx.commit()
}

pub(crate) fn notice(db:&Connection,owner:&str,conversation:&str)->rusqlite::Result<Option<Value>> {
    db.query_row("SELECT m.policy FROM channel_migrations m JOIN selections s ON s.owner=m.owner AND s.conversation=m.conversation WHERE m.owner=? AND m.conversation=? AND m.acknowledged=0 AND s.channel='hosted' ORDER BY m.created_at DESC LIMIT 1",params![owner,conversation],|r|r.get::<_,String>(0)).optional().map(|policy|policy.map(|id|json!({"id":id,"message":NOTICE,"channelId":"hosted","provider":"DeepSeek"})))
}

pub(crate) fn acknowledge(db:&Connection,owner:&str,conversation:&str,id:&str)->rusqlite::Result<()> {
    db.execute("UPDATE channel_migrations SET acknowledged=1 WHERE owner=? AND conversation=? AND policy=?",params![owner,conversation,id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn db()->Connection {
        let d=Connection::open_in_memory().unwrap();
        d.execute_batch("CREATE TABLE selections(owner TEXT,conversation TEXT,channel TEXT,model TEXT,PRIMARY KEY(owner,conversation));CREATE TABLE protected_state(kind TEXT,body TEXT);INSERT INTO protected_state VALUES('history','confirmed EPSG:4326'),('plan','approved'),('job','downloading'),('artifact','verified');").unwrap();init(&d).unwrap();d
    }
    #[test]
    fn owner_scoped_atomic_idempotent_migration_preserves_every_task_record() {
        let d=db();
        for (owner,c,ch) in [("a","default",LUNA_CHANNEL),("a","old",LUNA_CHANNEL),("b","other",LUNA_CHANNEL),("a","personal","private"),("a","other-sponsor","sponsor:other")] {
            d.execute("INSERT INTO selections VALUES(?,?,?,'original-model')",params![owner,c,ch]).unwrap();
        }
        let before:Vec<(String,String)>=d.prepare("SELECT * FROM protected_state").unwrap().query_map([],|r|Ok((r.get(0)?,r.get(1)?))).unwrap().map(Result::unwrap).collect();
        assert_eq!(migrate(&d,"a").unwrap(),2);assert_eq!(migrate(&d,"a").unwrap(),0);
        assert_eq!(d.query_row("SELECT count(*) FROM selections WHERE owner='a' AND channel='hosted'",[],|r|r.get::<_,usize>(0)).unwrap(),2);
        assert_eq!(d.query_row("SELECT channel FROM selections WHERE owner='b'",[],|r|r.get::<_,String>(0)).unwrap(),LUNA_CHANNEL);
        assert_eq!(d.query_row("SELECT count(*) FROM selections WHERE channel IN ('private','sponsor:other')",[],|r|r.get::<_,usize>(0)).unwrap(),2);
        assert!(notice(&d,"a","old").unwrap().is_some());assert!(notice(&d,"b","old").unwrap().is_none());
        acknowledge(&d,"b","old",POLICY).unwrap();assert!(notice(&d,"a","old").unwrap().is_some());
        acknowledge(&d,"a","old",POLICY).unwrap();migrate(&d,"a").unwrap();assert!(notice(&d,"a","old").unwrap().is_none());
        let after:Vec<(String,String)>=d.prepare("SELECT * FROM protected_state").unwrap().query_map([],|r|Ok((r.get(0)?,r.get(1)?))).unwrap().map(Result::unwrap).collect();assert_eq!(before,after);
    }
    #[test]
    fn saved_route_redirect_retains_newer_personal_choice_and_notice_acknowledgement() {
        let d=db();d.execute("INSERT INTO selections VALUES('a','c','private','model')",[]).unwrap();
        record_route(&d,"a","c","gpt-6-luna").unwrap();
        assert_eq!(d.query_row("SELECT channel FROM selections",[],|r|r.get::<_,String>(0)).unwrap(),"private");
        assert!(notice(&d,"a","c").unwrap().is_none());acknowledge(&d,"a","c",POLICY).unwrap();record_route(&d,"a","c","gpt-6-luna").unwrap();assert!(notice(&d,"a","c").unwrap().is_none());
        record_route(&d,"a","new","gpt-6-luna").unwrap();assert_eq!(d.query_row("SELECT channel FROM selections WHERE conversation='new'",[],|r|r.get::<_,String>(0)).unwrap(),"hosted");
        assert!(!retired("private"));assert!(!retired("sponsor:other"));
    }
}
