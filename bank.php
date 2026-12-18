<?php
declare(strict_types=1);
// 公益题库 1.0.0 · 作者 cc · PHP 7.4.33 / 8.x + pdo_sqlite。公开查询和同步，不提供远程删除。
// 可设置站点公开目录外的绝对路径。留空时优先使用原私有目录，无法创建时使用站内摘要库。
$dataDir = '';
// 摘要库请通过环境变量 CX_BANK_STORAGE_KEY 设置至少 32 字符的私有随机值。升级时请保留原值。
$storageKey = '';
// 脚本通过 HTTPS POST 调用。站点管理员可用 CX_BANK_DIR 环境变量覆盖上述设置。
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function reply(array $result, int $status=200): void {
    http_response_code($status);
    echo json_encode($result, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
    exit;
}
function expectValue(bool $ok, string $why='请求格式不正确'): void {
    if (!$ok) throw new InvalidArgumentException($why);
}
function cleanText($s,int $limit): string {
    expectValue(is_string($s) && strlen($s)<=$limit);
    $v=trim(preg_replace('/\s+/u',' ',$s));
    expectValue($v!=='' && strpos($v,"\0")===false);
    return $v;
}
function encodeData(array $a): string {return json_encode($a,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);}
function runSql(PDO $db,string $sql,array $args=[]): PDOStatement {
    $st=$db->prepare($sql);
    $st->execute($args);
    return $st;
}
function normalizeTask(array $in): array {
    $q=$in['q']??null;
    expectValue(is_array($q) && is_array($q['choices']??null));
    $type=$q['type']??'';
    expectValue(in_array($type,['单选题','多选题','判断题'],true));
    $title=cleanText($q['question']??null,12000);
    $group=cleanText($in['group']??'公共',160);
    $options=[];
    foreach($q['choices'] as $k=>$v){
        expectValue(is_string($k) && preg_match('/^[A-Z]$/D',$k)===1);
        $options[$k]=cleanText($v,5000);
    }
    expectValue(count($options)>=2 && count($options)<=26);
    expectValue(count(array_unique($options,SORT_STRING))===count($options),'选项重复，无法安全匹配');
    $ordered=array_values($options);
    // 引用选项字母、相对位置的题目必须保持顺序。
    $relative=preg_match('/以上|上述|前[两三四五]项|选项\s*[A-Z]|[A-Z]\s*[和与、及或]\s*[A-Z]|(?:all|none) of the above|options? [A-Z]\b/iu', $title.' '.implode(' ',$ordered));
    if(!$relative) sort($ordered,SORT_STRING);
    $doc=encodeData([$group,$type,$title,$relative?$options:$ordered]);
    return [hash('sha256',$doc),$doc,$options,$type];
}
function standardAnswer(array $item, array $options, string $type): string {
    expectValue(count($item)===2 && isset($item['q'],$item['rightAnswerContent']));
    $value=cleanText($item['rightAnswerContent'],128);
    if($type==='判断题'){
        expectValue(in_array($value,['对','错'],true) && count($options)===2 &&
            in_array('对',$options,true) && in_array('错',$options,true));
        return encodeData([$value]);
    }
    expectValue(preg_match('/^[A-Z](?:[ ,，、]?[A-Z])*$/D',$value)===1,'标准答案格式错误');
    $letters=str_split(str_replace([' ', '，','、',','],'',$value));
    expectValue($type==='多选题'?count($letters)>=2:count($letters)===1);
    $answers=[];
    foreach($letters as $label){
        expectValue(isset($options[$label]) && !in_array($options[$label],$answers,true),'标准答案与选项不匹配');
        $answers[]=$options[$label];
    }
    sort($answers,SORT_STRING);
    return encodeData($answers);
}
function taskForStorage(array $data,string $secret): array {
    [$id,$doc,$options,$type]=normalizeTask($data);
    if($secret!==''){
        $id=hash_hmac('sha256','question:'.$doc,$secret);
        $doc='';
    }
    return [$id,$doc,$options,$type];
}
function optionForStorage(string $secret,string $id,string $text): string {
    return $secret===''?$text:hash_hmac('sha256','choice:'.$id.':'.$text,$secret);
}
// 用一条 SELECT 读取整批，按请求顺序回传。查题时不持有写锁。
function lookupBatch(PDO $db,array $in,string $secret): array {
    $items=$in['items']??null;
    expectValue(is_array($items) && count($items)>=1 && count($items)<=20 && array_keys($items)===range(0,count($items)-1));
    $tasks=[];$ids=[];
    foreach($items as $q){
        try{
            [$id,,$options]=taskForStorage(['group'=>$in['group']??'公共','q'=>$q],$secret);
            $tasks[]=[$id,$options];$ids[$id]=$id;
        }catch(InvalidArgumentException $e){$tasks[]=null;}
    }
    $matches=[];$hits=[];$results=[];
    if($ids){
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $st=runSql($db,"SELECT id,answer,revision FROM verified_v2 WHERE conflict=0 AND id IN ($marks)",array_values($ids));
        foreach($st->fetchAll(PDO::FETCH_ASSOC) as $row)$matches[$row['id']]=$row;
        $st->closeCursor();
    }
    foreach($tasks as $task){
        if(!$task){$results[]=['state'=>'invalid'];continue;}
        [$id,$options]=$task;
        if(!isset($matches[$id])){$results[]=['state'=>'miss'];continue;}
        $row=$matches[$id];
        $answers=json_decode($row['answer'],true,32,JSON_THROW_ON_ERROR);
        $picks=[];
        foreach($options as $label=>$text)if(in_array(optionForStorage($secret,$id,$text),$answers,true))$picks[]=$label;
        if(!$picks || count($picks)!==count($answers)){$results[]=['state'=>'invalid'];continue;}
        $hits[$id]=($hits[$id]??0)+1;
        $results[]=['state'=>'hit','picks'=>$picks,'source'=>'rightAnswerContent'];
    }
    // 统计使用独立的短事务。繁忙时优先返回查询结果。
    if($hits){
        try{
            $db->exec('PRAGMA busy_timeout=150');
            $db->beginTransaction();
            $update=$db->prepare('UPDATE verified_v2 SET hits=hits+? WHERE id=? AND revision=? AND conflict=0');
            foreach($hits as $id=>$n)$update->execute([$n,$id,$matches[$id]['revision']]);
            $db->commit();
        }catch(PDOException $e){if($db->inTransaction())$db->rollBack();}
    }
    return ['state'=>'batch','results'=>$results];
}
function processTask(PDO $db,array $in,string $op,string $secret): array {
    if($op==='lookup_batch')return lookupBatch($db,$in,$secret);
    if($op==='lookup'){
        $one=lookupBatch($db,['group'=>$in['group']??'公共','items'=>[$in['q']??null]],$secret)['results'][0];
        expectValue($one['state']!=='invalid','请检查题目和选项');
        return $one;
    }
    if($op==='stats'){
        $s=$db->query('SELECT count(*) AS total, coalesce(sum(hits),0) AS hits FROM verified_v2 WHERE conflict=0')->fetch(PDO::FETCH_ASSOC);
        return ['state'=>'ready','total'=>(int)$s['total'],'hits'=>(int)$s['hits']];
    }
    if($op==='publish'){
        expectValue(($in['source']??null)==='work/view' && count($in)===5);
        $items=$in['items']??null;
        expectValue(is_array($items) && count($items)>0 && count($items)<=40);
        $results=[];
        foreach($items as $item){
            try{
                expectValue(is_array($item));
                [$id,$doc,$options,$type]=taskForStorage(['group'=>$in['group']??'公共','q'=>$item['q']??null],$secret);
                $answer=standardAnswer($item,$options,$type);
                if($secret!==''){
                    $digests=[];
                    foreach(json_decode($answer,true,32,JSON_THROW_ON_ERROR) as $value){
                        $digests[]=optionForStorage($secret,$id,$value);
                    }
                    sort($digests,SORT_STRING);
                    $answer=encodeData($digests);
                }
            }catch(InvalidArgumentException $e){$results[]='invalid';continue;}
            $row=runSql($db,'SELECT answer,conflict FROM verified_v2 WHERE id=?',[$id])->fetch(PDO::FETCH_ASSOC);
            if(!$row){
                runSql($db,'INSERT INTO verified_v2(id,doc,answer,revision,saved) VALUES(?,?,?,?,?)',
                    [$id,$doc,$answer,bin2hex(random_bytes(16)),time()]);
                $results[]='saved';
            }elseif(!$row['conflict'] && $row['answer']===$answer){
                $results[]='duplicate';
            }else{
                // 相同题目出现不同标准答案时，暂停共享，等待管理员核对。
                runSql($db,'UPDATE verified_v2 SET conflict=1 WHERE id=?',[$id]);
                $results[]='conflict';
            }
        }
        return ['state'=>'published','results'=>$results];
    }
    throw new InvalidArgumentException('不支持的操作');
}
function ensureDirectory(string $dir): bool {
    return @is_dir($dir) || @mkdir($dir,0700,true) || @is_dir($dir);
}
function storageLocation(string $dataDir,string $storageKey): array {
    $root=empty($_SERVER['DOCUMENT_ROOT'])?false:@realpath($_SERVER['DOCUMENT_ROOT']);
    $explicit=getenv('CX_BANK_DIR')?:$dataDir;
    $private=$explicit?:($root?dirname($root).'/.cx-bank-'.substr(hash('sha256',__FILE__),0,12):'');
    $local=__DIR__.'/.cx-bank-data';
    $localDb=$local.'/lookup-'.substr(hash_hmac('sha256','file',$storageKey),0,32).'.sqlite';
    // 有显式配置或已能看到原数据库时，禁止因权限错误悄悄换库。
    $oldExists=$private!=='' && @is_file($private.'/questions.sqlite');
    $newExists=@is_file($localDb);
    if(!$explicit && $oldExists && $newExists)
        reply(['error'=>'发现两套题库，请核对备份并用 $dataDir 指定原私有库，或迁移后仅保留一套'],503);
    if($explicit || $oldExists || (!$newExists && $private!=='' && ensureDirectory($private) && @is_writable($private))){
        if(!$root || !ensureDirectory($private))
            reply(['error'=>'指定的私有目录无法创建，请检查 $dataDir 的写权限和 open_basedir'],503);
        $real=@realpath($private);
        if(!$real || !@is_writable($real) || strpos(strtolower($real.DIRECTORY_SEPARATOR),strtolower(rtrim($root,'/\\').DIRECTORY_SEPARATOR))===0)
            reply(['error'=>'私有目录须在网站公开目录外且 PHP 可写，请检查 $dataDir'],503);
        if(@is_link($real.'/questions.sqlite'))reply(['error'=>'不支持数据库文件软链接'],503);
        return [$real.'/questions.sqlite',''];
    }
    // 受限主机仅写入 HMAC 索引，不在公开目录下创建明文题库。
    if(strlen($storageKey)<32)reply(['error'=>'请设置 CX_BANK_STORAGE_KEY 或配置站外可写的 CX_BANK_DIR'],503);
    if(!ensureDirectory($local) || @is_link($local) || !@is_writable($local) || @is_link($localDb))
        reply(['error'=>'请在 bank.php 同级创建 .cx-bank-data 目录，授予 PHP 运行用户读写权限'],503);
    if(!$newExists && function_exists('glob') && glob($local.'/lookup-*.sqlite'))
        reply(['error'=>'摘要库随机值不匹配，请还原原来的 $storageKey'],503);
    if(!@file_exists($local.'/.htaccess') && !@is_link($local.'/.htaccess')){
        @file_put_contents($local.'/.htaccess',"Require all denied\n",LOCK_EX);
    }
    return [$localDb,$storageKey];
}
if(($_SERVER['REQUEST_METHOD']??'')==='GET'){
    reply(['service'=>'公益题库','author'=>'cc','version'=>'1.0.0','protocol'=>2,'pdo_sqlite'=>extension_loaded('pdo_sqlite'),'hint'=>'查题和同步均开放。请在油猴面板中测试连接']);
}
if(($_SERVER['REQUEST_METHOD']??'')!=='POST')reply(['error'=>'需要 POST'],405);
if(!extension_loaded('pdo_sqlite'))reply(['error'=>'请开启 pdo_sqlite'],503);
if(strpos(strtolower($_SERVER['CONTENT_TYPE']??''),'application/json')!==0)reply(['error'=>'需要 JSON'],415);
$raw=file_get_contents('php://input',false,null,0,65537);
if($raw===false || strlen($raw)>65536)reply(['error'=>'数据过长'],413);
try{
    $in=json_decode($raw,true,16,JSON_THROW_ON_ERROR);
    $op=$in['op']??'';
    expectValue(is_array($in) && ($in['protocol']??0)===2 && in_array($op,['stats','lookup','lookup_batch','publish'],true),'请更新助手与题库到新版');
    $write=$op==='publish';
    umask(0077);
    [$dbPath,$secret]=storageLocation($dataDir,getenv('CX_BANK_STORAGE_KEY')?:$storageKey);
    if(@is_file($dbPath) && !@is_writable($dbPath))reply(['error'=>'数据库文件只读，请授予 PHP 运行用户读写权限'],503);
    $db=new PDO('sqlite:'.$dbPath,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA busy_timeout=4500');
    $db->exec('CREATE TABLE IF NOT EXISTS verified_v2(id TEXT PRIMARY KEY,doc TEXT NOT NULL,answer TEXT NOT NULL,revision TEXT NOT NULL,hits INTEGER DEFAULT 0,saved INTEGER,conflict INTEGER DEFAULT 0)');
    if($write)$db->exec('BEGIN IMMEDIATE');
    try{
        $out=processTask($db,$in,$op,$secret);
        if($op==='stats')$out['storage']=$secret===''?'private':'digest';
        if($write)$db->exec('COMMIT');
    }catch(Throwable $e){if($write)$db->exec('ROLLBACK');throw $e;}
    reply($out+['protocol'=>2,'canPublish'=>true,'version'=>'1.0.0','author'=>'cc','batch'=>true]);
}catch(InvalidArgumentException $e){reply(['error'=>$e->getMessage()],422);}
catch(JsonException $e){reply(['error'=>'无效的 JSON'],400);}
catch(Throwable $e){reply(['error'=>'题库暂时不可用，请检查 PHP、SQLite 与私有目录权限'],503);}
