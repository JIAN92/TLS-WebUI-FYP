from .long_paths import io_path
import math

def update_peak(vectors,time,peaks,envelopes):
    for index,vector in enumerate(vectors):
        norm=math.sqrt(sum(value*value for value in vector))
        for component,value in enumerate(vector):
            envelopes[index][component]=max(envelopes[index][component],abs(value))
        if peaks[index] is None or norm>peaks[index]["resultant"]:
            peaks[index]={"vector":list(vector),"resultant":norm,"time_s":time}

def complete_force_statistics(path,count,theta_deg=0):
    with io_path(path).open("r",encoding="utf-8-sig",errors="strict") as stream:
        return _statistics_stream(stream,count,theta_deg)

def _statistics_stream(stream,count,theta_deg):
    peaks=[None]*count
    envelopes=[[0.,0.,0.] for _ in range(count)]
    theta=math.radians(theta_deg)
    for line in stream:
        try:
            numbers=[float(value) for value in line.replace(","," ").split()]
        except ValueError:
            continue
        if len(numbers)<count+1:
            continue
        time,values=numbers[0],numbers[1:]
        if not all(math.isfinite(value) for value in numbers):
            raise ValueError("Non-finite wind force record")
        if len(values)==3*count:
            vectors=[values[3*i:3*i+3] for i in range(count)]
        elif len(values)==2*count:
            vectors=[values[2*i:2*i+2]+[0.] for i in range(count)]
        elif len(values)==count:
            vectors=[[value*math.cos(theta),value*math.sin(theta),0.] for value in values]
        else:
            raise ValueError("Wind force columns do not match load points")
        update_peak(vectors,time,peaks,envelopes)
    return peaks,envelopes
