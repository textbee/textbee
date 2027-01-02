package com.vernu.sms.dtos

data class RatingRequestResponse(val data: Answer? = null) {
    data class Answer(val ask: Boolean? = null)
}
