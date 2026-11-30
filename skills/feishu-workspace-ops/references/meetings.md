# 妙记 & 会议（Minutes / VC v1）

- 查妙记元信息：`GET /open-apis/minutes/v1/minutes/:minute_token`
- 导出妙记逐字稿：`GET /open-apis/minutes/v1/minutes/:minute_token/transcript`
- 按会议号查会议记录：`GET /open-apis/vc/v1/meetings/list_by_no`，在 `params` 传 `meeting_no` 和秒级 `start_time`、`end_time`。
