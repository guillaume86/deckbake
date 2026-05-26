#!/usr/bin/env bash
echo "hello, deckbake"
#$ wait 600
#$ marker greeted

uname -srm
#$ wait 600
#$ marker uname

date -u
#$ wait 800
#$ marker dated
