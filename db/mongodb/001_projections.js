// Run with mongosh on the selected projection database. _id is the Postgres UUID as text.
const uuid = { bsonType: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' };
const version = { bsonType: ['int','long'], minimum: 1 };
const text = { bsonType: 'string' };
const date = { bsonType: 'date' };
function configure(name, properties, required) {
  const validator = { $jsonSchema: { bsonType:'object', additionalProperties:false, properties, required } };
  if (!db.getCollectionNames().includes(name)) db.createCollection(name, {validator});
  else {
    const result=db.runCommand({collMod:name,validator,validationLevel:'strict',validationAction:'error'});
    if (!result.ok) throw Error(result.errmsg);
  }
}
configure('event_pages', {
  _id:uuid, version, title:text, category:text, hostId:uuid, hostName:text,
  description:text, posterAssetId:text, performers:{bsonType:'array',items:text,maxItems:500},
  rating:{bsonType:['int','double','decimal'],minimum:0,maximum:5}, updatedAt:date
}, ['_id','version','title','category','hostId','hostName','updatedAt']);
// Detail and personal reads use the unique _id index. No performance arrays or private buyer data on public pages.
configure('recommendations', {
  _id:uuid, version, eventIds:{bsonType:'array',items:uuid,uniqueItems:true,maxItems:100},
  updatedAt:date,expiresAt:date
}, ['_id','version','eventIds','updatedAt','expiresAt']);
db.recommendations.createIndex({expiresAt:1},{expireAfterSeconds:0,name:'recommendations_expiry'});
