# 会议记录与妙记

## 按会议号查记录

准备会议号及查询时段。将起止时间换算成秒级时间戳。

```json
{"identity":"user","method":"GET","path":"vc/v1/meetings/list_by_no","params":{"meeting_no":"<会议号>","start_time":"<开始秒级时间戳>","end_time":"<结束秒级时间戳>"}}
```

从 `data.meeting_briefs` 取记录，核对会议号和标题。返回多场时按用户提供的时间或其他线索定位。若 `data.has_more=true`，将 `data.page_token` 填回查询参数。

## 查看妙记或逐字稿

从妙记链接取得 `minute_token`。会议号用于定位会议记录，读取妙记时使用对应妙记的 token。

```json
{"identity":"user","method":"GET","path":"minutes/v1/minutes/<minute_token>"}
```

用返回的妙记信息确认目标。需要逐字稿时，查询同一个 token 的产物，读取 `data.transcript`。

```json
{"identity":"user","method":"GET","path":"minutes/v1/minutes/<minute_token>/artifacts"}
```

若产物为空或接口返回权限错误，按实际结果说明可用内容及补权入口。

## 补充参考

- [飞书按会议号查询](https://open.feishu.cn/document/server-docs/vc-v1/meeting/list_by_no.md)
